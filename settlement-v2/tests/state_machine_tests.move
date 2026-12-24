#[test_only]
module settlement_v2::state_machine_tests;

use std::ascii;
use std::string::String;
use std::type_name;
use sui::clock;
use sui::coin;
use sui::test_scenario;
use settlement_v2::config::{Self, AdminCap, ProtocolConfig};
use settlement_v2::fees::{Self, FeeAdminCap, FeePolicy};
use settlement_v2::session::{Self, TradeSession};
use settlement_v2::test_asset::{Self, TestAsset};
use settlement_v2::test_token;
use settlement_v2::usdc::USDC;

const TTL: u64 = 3_600_000;

fun utf8_type<T>(): String {
    std::string::utf8(ascii::into_bytes(type_name::with_defining_ids<T>().into_string()))
}
fun asset_type(): String { utf8_type<TestAsset>() }
fun usdc_type(): String { utf8_type<USDC>() }
fun coin_type(): String { utf8_type<coin::Coin<USDC>>() }
fun token_type(): String { utf8_type<coin::Coin<test_token::TOKEN>>() }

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
#[expected_failure(abort_code = 1)]
fun deposit_after_lock_rejected() {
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
    let taker_coin = coin::mint_for_testing<USDC>(100_000, s.ctx());
    session::deposit<USDC, TestAsset>(&mut session, asset, &clock, s.ctx());
    session::set_ready<USDC>(&mut session, true, &clock, s.ctx());
    test_scenario::return_shared(session);
    s.next_tx(@0xB);
    let mut session = s.take_shared<TradeSession<USDC>>();
    session::deposit_coin<USDC, USDC>(&mut session, taker_coin, 0, &clock, s.ctx());
    session::set_ready<USDC>(&mut session, true, &clock, s.ctx());
    test_scenario::return_shared(session);
    s.next_tx(@0xA);
    let mut session = s.take_shared<TradeSession<USDC>>();
    let late = coin::mint_for_testing<USDC>(1, s.ctx());
    session::deposit_coin<USDC, USDC>(&mut session, late, 0, &clock, s.ctx());
    test_scenario::return_shared(session);
    clock::destroy_for_testing(clock);
    s.end();
}

#[test]
#[expected_failure(abort_code = 1)]
fun set_ready_after_lock_rejected() {
    let (mut s, clock) = setup();
    s.next_tx(@0xA);
    let config = s.take_shared<ProtocolConfig>();
    let policy = s.take_shared<FeePolicy>();
    let fee_coin = coin::mint_for_testing<USDC>(1_000_000, s.ctx());
    let _sid = session::create_session<USDC>(
        &config, &policy, @0xB, TTL,
        vector[@0x0], vector[coin_type()], vector[100_000],
        vector[@0x0], vector[coin_type()], vector[100_000],
        fee_coin, &clock, s.ctx(),
    );
    test_scenario::return_shared(config);
    test_scenario::return_shared(policy);
    s.next_tx(@0xA);
    let mut session = s.take_shared<TradeSession<USDC>>();
    let maker_coin = coin::mint_for_testing<USDC>(100_000, s.ctx());
    session::deposit_coin<USDC, USDC>(&mut session, maker_coin, 0, &clock, s.ctx());
    session::set_ready<USDC>(&mut session, true, &clock, s.ctx());
    test_scenario::return_shared(session);
    s.next_tx(@0xB);
    let taker_coin = coin::mint_for_testing<USDC>(100_000, s.ctx());
    let mut session = s.take_shared<TradeSession<USDC>>();
    session::deposit_coin<USDC, USDC>(&mut session, taker_coin, 0, &clock, s.ctx());
    session::set_ready<USDC>(&mut session, true, &clock, s.ctx());
    test_scenario::return_shared(session);
    s.next_tx(@0xA);
    let mut session = s.take_shared<TradeSession<USDC>>();
    session::set_ready<USDC>(&mut session, false, &clock, s.ctx());
    test_scenario::return_shared(session);
    clock::destroy_for_testing(clock);
    s.end();
}

#[test]
#[expected_failure(abort_code = 1)]
fun cancel_after_lock_rejected() {
    let (mut s, clock) = setup();
    s.next_tx(@0xA);
    let config = s.take_shared<ProtocolConfig>();
    let policy = s.take_shared<FeePolicy>();
    let fee_coin = coin::mint_for_testing<USDC>(1_000_000, s.ctx());
    let _sid = session::create_session<USDC>(
        &config, &policy, @0xB, TTL,
        vector[@0x0], vector[coin_type()], vector[100_000],
        vector[@0x0], vector[coin_type()], vector[100_000],
        fee_coin, &clock, s.ctx(),
    );
    test_scenario::return_shared(config);
    test_scenario::return_shared(policy);
    s.next_tx(@0xA);
    let mut session = s.take_shared<TradeSession<USDC>>();
    let maker_coin = coin::mint_for_testing<USDC>(100_000, s.ctx());
    session::deposit_coin<USDC, USDC>(&mut session, maker_coin, 0, &clock, s.ctx());
    session::set_ready<USDC>(&mut session, true, &clock, s.ctx());
    test_scenario::return_shared(session);
    s.next_tx(@0xB);
    let taker_coin = coin::mint_for_testing<USDC>(100_000, s.ctx());
    let mut session = s.take_shared<TradeSession<USDC>>();
    session::deposit_coin<USDC, USDC>(&mut session, taker_coin, 0, &clock, s.ctx());
    session::set_ready<USDC>(&mut session, true, &clock, s.ctx());
    test_scenario::return_shared(session);
    s.next_tx(@0xA);
    let mut session = s.take_shared<TradeSession<USDC>>();
    session::cancel<USDC>(&mut session, s.ctx());
    test_scenario::return_shared(session);
    clock::destroy_for_testing(clock);
    s.end();
}

#[test]
#[expected_failure(abort_code = 1)]
fun approve_cancel_before_lock_rejected() {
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
    session::approve_cancel<USDC>(&mut session, s.ctx());
    test_scenario::return_shared(session);
    clock::destroy_for_testing(clock);
    s.end();
}

#[test]
fun pause_does_not_block_existing_settlement() {
    let (mut s, clock) = setup();
    s.next_tx(@0xA);
    let cap = s.take_from_sender<AdminCap>();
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
    let mut config = config;
    config::set_paused(&cap, &mut config, true, s.ctx());
    s.return_to_sender(cap);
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
    let config = s.take_shared<ProtocolConfig>();
    let mut session = s.take_shared<TradeSession<USDC>>();
    session::set_ready<USDC>(&mut session, true, &clock, s.ctx());
    let mut ticket = session::begin_swap<USDC>(&mut session, &clock);
    session::take_and_deliver<USDC, TestAsset>(&mut session, &mut ticket, 0, 0, s.ctx());
    session::take_and_deliver<USDC, coin::Coin<USDC>>(&mut session, &mut ticket, 1, 0, s.ctx());
    session::settle<USDC>(&mut session, ticket, &config, &clock, s.ctx());
    assert!(session::status<USDC>(&session) == 3, 1);
    test_scenario::return_shared(config);
    test_scenario::return_shared(session);
    clock::destroy_for_testing(clock);
    s.end();
}

#[test]
fun fee_change_does_not_change_existing_session_fee() {
    let (mut s, clock) = setup();
    s.next_tx(@0xA);
    let cap = s.take_from_sender<FeeAdminCap>();
    let config = s.take_shared<ProtocolConfig>();
    let mut policy = s.take_shared<FeePolicy>();
    let fee_coin = coin::mint_for_testing<USDC>(1_000_000, s.ctx());
    let _sid = session::create_session<USDC>(
        &config, &policy, @0xB, TTL,
        vector[@0x0], vector[asset_type()], vector[0],
        vector[@0x0], vector[coin_type()], vector[100_000],
        fee_coin, &clock, s.ctx(),
    );
    fees::set_default(&cap, &mut policy, fees::new_rule(0, 0, 2_000_000, 0, true), s.ctx());
    s.return_to_sender(cap);
    test_scenario::return_shared(config);
    test_scenario::return_shared(policy);
    s.next_tx(@0xA);
    let session = s.take_shared<TradeSession<USDC>>();
    assert!(session::fee_amount<USDC>(&session) == 250_000, 1);
    test_scenario::return_shared(session);
    clock::destroy_for_testing(clock);
    s.end();
}

#[test]
fun nine_item_token_settlement() {
    let (mut s, clock) = setup();
    s.next_tx(@0xA);
    let config = s.take_shared<ProtocolConfig>();
    let policy = s.take_shared<FeePolicy>();
    let fee_coin = coin::mint_for_testing<USDC>(1_000_000, s.ctx());
    let t = token_type();
    let _sid = session::create_session<USDC>(
        &config, &policy, @0xB, TTL,
        vector[@0x0, @0x0, @0x0, @0x0, @0x0], vector[t, t, t, t, t], vector[1, 2, 3, 4, 5],
        vector[@0x0, @0x0, @0x0, @0x0], vector[t, t, t, t], vector[6, 7, 8, 9],
        fee_coin, &clock, s.ctx(),
    );
    test_scenario::return_shared(config);
    test_scenario::return_shared(policy);

    s.next_tx(@0xA);
    let a1 = coin::mint_for_testing<test_token::TOKEN>(1, s.ctx());
    let a2 = coin::mint_for_testing<test_token::TOKEN>(2, s.ctx());
    let a3 = coin::mint_for_testing<test_token::TOKEN>(3, s.ctx());
    let a4 = coin::mint_for_testing<test_token::TOKEN>(4, s.ctx());
    let a5 = coin::mint_for_testing<test_token::TOKEN>(5, s.ctx());
    let mut session = s.take_shared<TradeSession<USDC>>();
    session::deposit_coin<USDC, test_token::TOKEN>(&mut session, a1, 0, &clock, s.ctx());
    session::deposit_coin<USDC, test_token::TOKEN>(&mut session, a2, 1, &clock, s.ctx());
    session::deposit_coin<USDC, test_token::TOKEN>(&mut session, a3, 2, &clock, s.ctx());
    session::deposit_coin<USDC, test_token::TOKEN>(&mut session, a4, 3, &clock, s.ctx());
    session::deposit_coin<USDC, test_token::TOKEN>(&mut session, a5, 4, &clock, s.ctx());
    session::set_ready<USDC>(&mut session, true, &clock, s.ctx());
    test_scenario::return_shared(session);

    s.next_tx(@0xB);
    let b1 = coin::mint_for_testing<test_token::TOKEN>(6, s.ctx());
    let b2 = coin::mint_for_testing<test_token::TOKEN>(7, s.ctx());
    let b3 = coin::mint_for_testing<test_token::TOKEN>(8, s.ctx());
    let b4 = coin::mint_for_testing<test_token::TOKEN>(9, s.ctx());
    let mut session = s.take_shared<TradeSession<USDC>>();
    session::deposit_coin<USDC, test_token::TOKEN>(&mut session, b1, 0, &clock, s.ctx());
    session::deposit_coin<USDC, test_token::TOKEN>(&mut session, b2, 1, &clock, s.ctx());
    session::deposit_coin<USDC, test_token::TOKEN>(&mut session, b3, 2, &clock, s.ctx());
    session::deposit_coin<USDC, test_token::TOKEN>(&mut session, b4, 3, &clock, s.ctx());
    session::set_ready<USDC>(&mut session, true, &clock, s.ctx());
    let config = s.take_shared<ProtocolConfig>();
    let mut ticket = session::begin_swap<USDC>(&mut session, &clock);
    let mut i = 0;
    while (i < 5) {
        session::take_and_deliver<USDC, coin::Coin<test_token::TOKEN>>(&mut session, &mut ticket, 0, i, s.ctx());
        i = i + 1;
    };
    let mut j = 0;
    while (j < 4) {
        session::take_and_deliver<USDC, coin::Coin<test_token::TOKEN>>(&mut session, &mut ticket, 1, j, s.ctx());
        j = j + 1;
    };
    session::settle<USDC>(&mut session, ticket, &config, &clock, s.ctx());
    assert!(session::status<USDC>(&session) == 3, 1);
    test_scenario::return_shared(config);
    test_scenario::return_shared(session);
    clock::destroy_for_testing(clock);
    s.end();
}
