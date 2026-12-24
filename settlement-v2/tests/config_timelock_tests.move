#[test_only]
module settlement_v2::config_timelock_tests;

use sui::clock;
use sui::test_scenario;
use settlement_v2::config::{Self, AdminCap, ProtocolConfig};
use settlement_v2::config_timelock::{Self, ConfigTimelock};

const DELAY: u64 = 48 * 60 * 60 * 1000;

#[test]
fun timelocked_treasury_applies_after_delay() {
    let mut s = test_scenario::begin(@0xA);
    config::init_for_testing(s.ctx());
    s.next_tx(@0xA);
    let cap = s.take_from_sender<AdminCap>();
    let mut cfg = s.take_shared<ProtocolConfig>();
    config_timelock::create(cap, &cfg, DELAY, s.ctx());
    test_scenario::return_shared(cfg);

    s.next_tx(@0xA);
    let mut cfg = s.take_shared<ProtocolConfig>();
    let mut timelock = s.take_shared<ConfigTimelock>();
    let mut clock = clock::create_for_testing(s.ctx());
    let id = config_timelock::propose_treasury(&mut timelock, &cfg, @0xB, b"treasury".to_string(), &clock, s.ctx());
    clock::increment_for_testing(&mut clock, DELAY + 1);
    config_timelock::execute(&mut timelock, &mut cfg, id, &clock, s.ctx());
    assert!(config::treasury(&cfg) == @0xB, 20);
    test_scenario::return_shared(cfg);
    test_scenario::return_shared(timelock);
    clock::destroy_for_testing(clock);
    s.end();
}

#[test, expected_failure(abort_code = 8)]
fun treasury_before_delay_fails() {
    let mut s = test_scenario::begin(@0xA);
    config::init_for_testing(s.ctx());
    s.next_tx(@0xA);
    let cap = s.take_from_sender<AdminCap>();
    let mut cfg = s.take_shared<ProtocolConfig>();
    config_timelock::create(cap, &cfg, DELAY, s.ctx());
    test_scenario::return_shared(cfg);
    s.next_tx(@0xA);
    let mut cfg = s.take_shared<ProtocolConfig>();
    let mut timelock = s.take_shared<ConfigTimelock>();
    let clock = clock::create_for_testing(s.ctx());
    let id = config_timelock::propose_treasury(&mut timelock, &cfg, @0xB, b"treasury".to_string(), &clock, s.ctx());
    config_timelock::execute(&mut timelock, &mut cfg, id, &clock, s.ctx());
    test_scenario::return_shared(cfg);
    test_scenario::return_shared(timelock);
    clock::destroy_for_testing(clock);
    s.end();
}

#[test]
fun admin_rotation_moves_the_vault_admin() {
    let mut s = test_scenario::begin(@0xA);
    config::init_for_testing(s.ctx());
    s.next_tx(@0xA);
    let cap = s.take_from_sender<AdminCap>();
    let mut cfg = s.take_shared<ProtocolConfig>();
    config_timelock::create(cap, &cfg, DELAY, s.ctx());
    test_scenario::return_shared(cfg);
    s.next_tx(@0xA);
    let mut cfg = s.take_shared<ProtocolConfig>();
    let mut timelock = s.take_shared<ConfigTimelock>();
    let mut clock = clock::create_for_testing(s.ctx());
    let id = config_timelock::propose_admin(&mut timelock, &cfg, @0xB, b"admin".to_string(), &clock, s.ctx());
    clock::increment_for_testing(&mut clock, DELAY + 1);
    config_timelock::execute(&mut timelock, &mut cfg, id, &clock, s.ctx());
    assert!(config::admin_of(&cfg) == @0xB, 21);
    assert!(config_timelock::admin_of(&timelock) == @0xB, 22);
    test_scenario::return_shared(cfg);
    test_scenario::return_shared(timelock);
    clock::destroy_for_testing(clock);
    s.end();
}
