#[test_only]
module settlement_v2::fee_admin_tests;

use sui::test_scenario;
use settlement_v2::config::{Self, AdminCap, ProtocolConfig};
use settlement_v2::fees::{Self, FeePolicy, cash_bps_of, max_fee_of, min_fee_of, per_item_of};

#[test]
fun init_pins_live_default_fee() {
    let mut s = test_scenario::begin(@0xA);
    fees::init_for_testing(s.ctx());
    s.next_tx(@0xA);
    let policy = s.take_shared<FeePolicy>();
    let rule = fees::fee_for(&policy, b"default".to_string());
    assert!(cash_bps_of(&rule) == 10, 10);
    assert!(per_item_of(&rule) == 0, 11);
    assert!(min_fee_of(&rule) == 250_000, 12);
    assert!(max_fee_of(&rule) == 2_000_000_000_000, 13);
    test_scenario::return_shared(policy);
    s.end();
}

#[test]
fun current_admin_can_rotate_admin() {
    let mut s = test_scenario::begin(@0xA);
    fees::init_for_testing(s.ctx());
    s.next_tx(@0xA);
    let mut policy = s.take_shared<FeePolicy>();
    assert!(fees::admin_of(&policy) == @0xA, 1);
    fees::set_admin(&mut policy, @0xB, s.ctx());
    assert!(fees::admin_of(&policy) == @0xB, 2);
    test_scenario::return_shared(policy);
    s.end();
}

#[test, expected_failure(abort_code = 7)]
fun non_admin_cannot_rotate_admin() {
    let mut s = test_scenario::begin(@0xA);
    fees::init_for_testing(s.ctx());
    s.next_tx(@0xB);
    let mut policy = s.take_shared<FeePolicy>();
    fees::set_admin(&mut policy, @0xB, s.ctx());
    test_scenario::return_shared(policy);
    s.end();
}


#[test]
fun config_admin_rotation_requires_cap() {
    let mut s = test_scenario::begin(@0xA);
    config::init_for_testing(s.ctx());
    s.next_tx(@0xA);
    let cap = s.take_from_sender<AdminCap>();
    let mut cfg = s.take_shared<ProtocolConfig>();
    assert!(config::admin_of(&cfg) == @0xA, 20);
    config::set_admin(&cap, &mut cfg, @0xB, s.ctx());
    assert!(config::admin_of(&cfg) == @0xB, 21);
    s.return_to_sender(cap);
    test_scenario::return_shared(cfg);
    s.end();
}

#[test, expected_failure(abort_code = 3)]
fun non_admin_cannot_rotate_config_admin() {
    let mut s = test_scenario::begin(@0xA);
    config::init_for_testing(s.ctx());
    s.next_tx(@0xB);
    let cap = s.take_from_sender<AdminCap>();
    let mut cfg = s.take_shared<ProtocolConfig>();
    config::set_admin(&cap, &mut cfg, @0xC, s.ctx());
    s.return_to_sender(cap);
    test_scenario::return_shared(cfg);
    s.end();
}
