#[test_only]
module settlement_v2::fee_timelock_tests;

use std::string::String;
use sui::clock;
use sui::test_scenario;
use settlement_v2::fees::{Self, FeeAdminCap, FeePolicy, cash_bps_of, max_fee_of, min_fee_of, per_item_of};
use settlement_v2::fee_timelock::{Self, FeeTimelock};

const DELAY: u64 = 48 * 60 * 60 * 1000;

fun default_rule(): fees::FeeRule {
    fees::new_rule(25, 0, 500_000, 0, true)
}

#[test]
fun timelocked_default_fee_applies_after_delay() {
    let mut s = test_scenario::begin(@0xA);
    fees::init_for_testing(s.ctx());
    s.next_tx(@0xA);
    let cap = s.take_from_sender<FeeAdminCap>();
    let mut policy = s.take_shared<FeePolicy>();
    fee_timelock::create(cap, &policy, DELAY, s.ctx());
    test_scenario::return_shared(policy);

    s.next_tx(@0xA);
    let mut policy = s.take_shared<FeePolicy>();
    let mut timelock = s.take_shared<FeeTimelock>();
    let mut clock = clock::create_for_testing(s.ctx());
    let id = fee_timelock::propose_default(&mut timelock, &policy, default_rule(), b"fee change".to_string(), &clock, s.ctx());
    assert!(fee_timelock::execute_after_ms(&fee_timelock::proposal(&timelock, id)) == DELAY, 11);
    clock::increment_for_testing(&mut clock, DELAY + 1);
    fee_timelock::execute(&mut timelock, &mut policy, id, &clock, s.ctx());
    let rule = fees::fee_for(&policy, b"default".to_string());
    assert!(cash_bps_of(&rule) == 25, 12);
    assert!(per_item_of(&rule) == 0, 13);
    assert!(min_fee_of(&rule) == 500_000, 14);
    assert!(max_fee_of(&rule) == 0, 15);
    test_scenario::return_shared(policy);
    test_scenario::return_shared(timelock);
    clock::destroy_for_testing(clock);
    s.end();
}

#[test, expected_failure(abort_code = 8)]
fun execution_before_delay_fails() {
    let mut s = test_scenario::begin(@0xA);
    fees::init_for_testing(s.ctx());
    s.next_tx(@0xA);
    let cap = s.take_from_sender<FeeAdminCap>();
    let mut policy = s.take_shared<FeePolicy>();
    fee_timelock::create(cap, &policy, DELAY, s.ctx());
    test_scenario::return_shared(policy);
    s.next_tx(@0xA);
    let mut policy = s.take_shared<FeePolicy>();
    let mut timelock = s.take_shared<FeeTimelock>();
    let mut clock = clock::create_for_testing(s.ctx());
    let id = fee_timelock::propose_default(&mut timelock, &policy, default_rule(), b"fee change".to_string(), &clock, s.ctx());
    fee_timelock::execute(&mut timelock, &mut policy, id, &clock, s.ctx());
    test_scenario::return_shared(policy);
    test_scenario::return_shared(timelock);
    clock::destroy_for_testing(clock);
    s.end();
}

#[test, expected_failure(abort_code = 7)]
fun cancelled_proposal_cannot_execute() {
    let mut s = test_scenario::begin(@0xA);
    fees::init_for_testing(s.ctx());
    s.next_tx(@0xA);
    let cap = s.take_from_sender<FeeAdminCap>();
    let mut policy = s.take_shared<FeePolicy>();
    fee_timelock::create(cap, &policy, DELAY, s.ctx());
    test_scenario::return_shared(policy);
    s.next_tx(@0xA);
    let mut policy = s.take_shared<FeePolicy>();
    let mut timelock = s.take_shared<FeeTimelock>();
    let mut clock = clock::create_for_testing(s.ctx());
    let id = fee_timelock::propose_default(&mut timelock, &policy, default_rule(), b"fee change".to_string(), &clock, s.ctx());
    fee_timelock::cancel(&mut timelock, id, s.ctx());
    clock::increment_for_testing(&mut clock, DELAY + 1);
    fee_timelock::execute(&mut timelock, &mut policy, id, &clock, s.ctx());
    test_scenario::return_shared(policy);
    test_scenario::return_shared(timelock);
    clock::destroy_for_testing(clock);
    s.end();
}

#[test]
fun policy_admin_rotation_does_not_freeze_timelock_execution() {
    let mut s = test_scenario::begin(@0xA);
    fees::init_for_testing(s.ctx());
    s.next_tx(@0xA);
    let cap = s.take_from_sender<FeeAdminCap>();
    let mut policy = s.take_shared<FeePolicy>();
    fee_timelock::create(cap, &policy, DELAY, s.ctx());
    test_scenario::return_shared(policy);

    s.next_tx(@0xA);
    let mut policy = s.take_shared<FeePolicy>();
    let mut timelock = s.take_shared<FeeTimelock>();
    let mut clock = clock::create_for_testing(s.ctx());
    let id = fee_timelock::propose_default(&mut timelock, &policy, default_rule(), b"fee change".to_string(), &clock, s.ctx());
    fees::set_admin(&mut policy, @0xB, s.ctx());
    s.next_tx(@0xB);
    clock::increment_for_testing(&mut clock, DELAY + 1);
    fee_timelock::execute(&mut timelock, &mut policy, id, &clock, s.ctx());
    let rule = fees::fee_for(&policy, b"default".to_string());
    assert!(cash_bps_of(&rule) == 25, 21);
    test_scenario::return_shared(policy);
    test_scenario::return_shared(timelock);
    clock::destroy_for_testing(clock);
    s.end();
}
