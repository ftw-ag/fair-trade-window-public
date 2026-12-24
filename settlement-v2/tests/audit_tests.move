#[test_only]
module settlement_v2::audit_tests;

use std::ascii;
use std::string::String;
use std::type_name;
use sui::clock;
use sui::coin;
use sui::test_scenario;
use sui::transfer;
use settlement_v2::config::{Self, ProtocolConfig};
use settlement_v2::fees::{Self, FeePolicy};
use settlement_v2::session::{Self, TradeSession};
use settlement_v2::test_asset::{Self, TestAsset};
use settlement_v2::usdc::USDC;

const TTL: u64 = 3_600_000;

fun utf8_type<T>(): String {
    std::string::utf8(ascii::into_bytes(type_name::with_defining_ids<T>().into_string()))
}
fun asset_type(): String { utf8_type<TestAsset>() }
fun usdc_type(): String { utf8_type<USDC>() }
fun coin_type(): String { utf8_type<coin::Coin<USDC>>() }

fun setup(): (test_scenario::Scenario, clock::Clock) {
    let mut s = test_scenario::begin(@0xA);
    config::init_for_testing(s.ctx());
    fees::init_for_testing(s.ctx());
    s.next_tx(@0xA);
    let mut policy = s.take_shared<FeePolicy>();
    fees::set_coin_type_for_testing(&mut policy, usdc_type());
    test_scenario::return_shared(policy);
    let clock = clock::create_for_testing(s.ctx());
    (s, clock)
}

#[test]
#[expected_failure(abort_code = 0)]
fun nonparticipant_cannot_deposit() {
    let (mut s, clock) = setup();
    s.next_tx(@0xA);
    let config = s.take_shared<ProtocolConfig>();
    let policy = s.take_shared<FeePolicy>();
    let fee_coin = coin::mint_for_testing<USDC>(1_000_000, s.ctx());
    let asset = test_asset::new(b"x".to_string(), s.ctx());
    let id = sui::object::id_to_address(&sui::object::id(&asset));
    let _sid = session::create_session<USDC>(
        &config, &policy, @0xB, TTL,
        vector[id], vector[asset_type()], vector[0],
        vector[@0x0], vector[coin_type()], vector[100_000],
        fee_coin, &clock, s.ctx(),
    );
    test_scenario::return_shared(config);
    test_scenario::return_shared(policy);
    s.next_tx(@0xC);
    let mut session = s.take_shared<TradeSession<USDC>>();
    session::deposit<USDC, TestAsset>(&mut session, asset, &clock, s.ctx());
    test_scenario::return_shared(session);
    clock::destroy_for_testing(clock);
    s.end();
}

#[test]
#[expected_failure(abort_code = 4)]
fun duplicate_object_in_one_basket_rejected() {
    let (mut s, clock) = setup();
    s.next_tx(@0xA);
    let config = s.take_shared<ProtocolConfig>();
    let policy = s.take_shared<FeePolicy>();
    let fee_coin = coin::mint_for_testing<USDC>(1_000_000, s.ctx());
    let asset = test_asset::new(b"x".to_string(), s.ctx());
    let id = sui::object::id_to_address(&sui::object::id(&asset));
    let _sid = session::create_session<USDC>(
        &config, &policy, @0xB, TTL,
        vector[id, id], vector[asset_type(), asset_type()], vector[0, 0],
        vector[@0x0], vector[coin_type()], vector[100_000],
        fee_coin, &clock, s.ctx(),
    );
    // Unreachable when create_session aborts; consumes the test asset.
    transfer::public_transfer(asset, @0xA);
    test_scenario::return_shared(config);
    test_scenario::return_shared(policy);
    clock::destroy_for_testing(clock);
    s.end();
}

#[test]
#[expected_failure(abort_code = 4)]
fun same_object_on_both_sides_rejected() {
    let (mut s, clock) = setup();
    s.next_tx(@0xA);
    let config = s.take_shared<ProtocolConfig>();
    let policy = s.take_shared<FeePolicy>();
    let fee_coin = coin::mint_for_testing<USDC>(1_000_000, s.ctx());
    let asset = test_asset::new(b"x".to_string(), s.ctx());
    let id = sui::object::id_to_address(&sui::object::id(&asset));
    let _sid = session::create_session<USDC>(
        &config, &policy, @0xB, TTL,
        vector[id], vector[asset_type()], vector[0],
        vector[id], vector[asset_type()], vector[0],
        fee_coin, &clock, s.ctx(),
    );
    // Unreachable when create_session aborts; consumes the test asset.
    transfer::public_transfer(asset, @0xA);
    test_scenario::return_shared(config);
    test_scenario::return_shared(policy);
    clock::destroy_for_testing(clock);
    s.end();
}

#[test]
#[expected_failure(abort_code = 10)]
fun cannot_ready_with_incomplete_basket() {
    let (mut s, clock) = setup();
    s.next_tx(@0xA);
    let config = s.take_shared<ProtocolConfig>();
    let policy = s.take_shared<FeePolicy>();
    let fee_coin = coin::mint_for_testing<USDC>(1_000_000, s.ctx());
    let asset = test_asset::new(b"x".to_string(), s.ctx());
    let id = sui::object::id_to_address(&sui::object::id(&asset));
    let _sid = session::create_session<USDC>(
        &config, &policy, @0xB, TTL,
        vector[id], vector[asset_type()], vector[0],
        vector[@0x0], vector[coin_type()], vector[100_000],
        fee_coin, &clock, s.ctx(),
    );
    test_scenario::return_shared(config);
    test_scenario::return_shared(policy);
    s.next_tx(@0xA);
    let mut session = s.take_shared<TradeSession<USDC>>();
    session::set_ready<USDC>(&mut session, true, &clock, s.ctx());
    // Unreachable when readiness aborts; consumes the test asset.
    transfer::public_transfer(asset, @0xA);
    test_scenario::return_shared(session);
    clock::destroy_for_testing(clock);
    s.end();
}

#[test]
#[expected_failure(abort_code = 14)]
fun cannot_begin_before_both_ready() {
    let (mut s, clock) = setup();
    s.next_tx(@0xA);
    let config = s.take_shared<ProtocolConfig>();
    let policy = s.take_shared<FeePolicy>();
    let fee_coin = coin::mint_for_testing<USDC>(1_000_000, s.ctx());
    let _sid = session::create_session<USDC>(
        &config, &policy, @0xB, TTL,
        vector[@0x0], vector[asset_type()], vector[0],
        vector[@0x0], vector[coin_type()], vector[100_000],
        fee_coin, &clock, s.ctx(),
    );
    test_scenario::return_shared(config);
    test_scenario::return_shared(policy);
    s.next_tx(@0xA);
    let mut session = s.take_shared<TradeSession<USDC>>();
    let ticket = session::begin_swap<USDC>(&mut session, &clock);
    // Unreachable when begin_swap aborts; present so the hot potato is consumed.
    let config = s.take_shared<ProtocolConfig>();
    session::settle<USDC>(&mut session, ticket, &config, &clock, s.ctx());
    test_scenario::return_shared(config);
    test_scenario::return_shared(session);
    clock::destroy_for_testing(clock);
    s.end();
}

#[test]
#[expected_failure(abort_code = 12)]
fun cannot_expire_before_deadline() {
    let (mut s, clock) = setup();
    s.next_tx(@0xA);
    let config = s.take_shared<ProtocolConfig>();
    let policy = s.take_shared<FeePolicy>();
    let fee_coin = coin::mint_for_testing<USDC>(1_000_000, s.ctx());
    let _sid = session::create_session<USDC>(
        &config, &policy, @0xB, TTL,
        vector[@0x0], vector[asset_type()], vector[0],
        vector[@0x0], vector[coin_type()], vector[100_000],
        fee_coin, &clock, s.ctx(),
    );
    test_scenario::return_shared(config);
    test_scenario::return_shared(policy);
    s.next_tx(@0xA);
    let mut session = s.take_shared<TradeSession<USDC>>();
    session::expire<USDC>(&mut session, &clock, s.ctx());
    test_scenario::return_shared(session);
    clock::destroy_for_testing(clock);
    s.end();
}

#[test]
#[expected_failure(abort_code = 1)]
fun cannot_withdraw_after_lock() {
    let (mut s, clock) = setup();
    s.next_tx(@0xA);
    let config = s.take_shared<ProtocolConfig>();
    let policy = s.take_shared<FeePolicy>();
    let fee_coin = coin::mint_for_testing<USDC>(1_000_000, s.ctx());
    let asset = test_asset::new(b"x".to_string(), s.ctx());
    let id = sui::object::id_to_address(&sui::object::id(&asset));
    let _sid = session::create_session<USDC>(
        &config, &policy, @0xB, TTL,
        vector[id], vector[asset_type()], vector[0],
        vector[@0x0], vector[coin_type()], vector[100_000],
        fee_coin, &clock, s.ctx(),
    );
    test_scenario::return_shared(config);
    test_scenario::return_shared(policy);
    s.next_tx(@0xA);
    let mut session = s.take_shared<TradeSession<USDC>>();
    session::deposit<USDC, TestAsset>(&mut session, asset, &clock, s.ctx());
    test_scenario::return_shared(session);
    s.next_tx(@0xB);
    let taker_coin = coin::mint_for_testing<USDC>(100_000, s.ctx());
    let mut session = s.take_shared<TradeSession<USDC>>();
    session::deposit_coin<USDC, USDC>(&mut session, taker_coin, 0, &clock, s.ctx());
    session::set_ready<USDC>(&mut session, true, &clock, s.ctx());
    test_scenario::return_shared(session);
    s.next_tx(@0xA);
    let mut session = s.take_shared<TradeSession<USDC>>();
    session::set_ready<USDC>(&mut session, true, &clock, s.ctx());
    session::withdraw<USDC, TestAsset>(&mut session, 0, s.ctx());
    test_scenario::return_shared(session);
    clock::destroy_for_testing(clock);
    s.end();
}

#[test]
#[expected_failure(abort_code = 0)]
fun nonparticipant_cannot_cancel() {
    let (mut s, clock) = setup();
    s.next_tx(@0xA);
    let config = s.take_shared<ProtocolConfig>();
    let policy = s.take_shared<FeePolicy>();
    let fee_coin = coin::mint_for_testing<USDC>(1_000_000, s.ctx());
    let _sid = session::create_session<USDC>(
        &config, &policy, @0xB, TTL,
        vector[@0x0], vector[asset_type()], vector[0],
        vector[@0x0], vector[coin_type()], vector[100_000],
        fee_coin, &clock, s.ctx(),
    );
    test_scenario::return_shared(config);
    test_scenario::return_shared(policy);
    s.next_tx(@0xC);
    let mut session = s.take_shared<TradeSession<USDC>>();
    session::cancel<USDC>(&mut session, s.ctx());
    test_scenario::return_shared(session);
    clock::destroy_for_testing(clock);
    s.end();
}
