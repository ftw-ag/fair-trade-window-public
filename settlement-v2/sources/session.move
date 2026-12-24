/// Settlement v2 — one state machine, contract-derived fees, generic objects.
module settlement_v2::session;

use std::ascii;
use std::string::{Self, String};
use std::type_name;
use std::vector;
use sui::balance::{Self, Balance};
use sui::clock::{Self, Clock};
use sui::coin::{Self, Coin};
use sui::dynamic_field as df;
use sui::dynamic_object_field as dof;
use sui::event;
use sui::object::{Self, ID, UID};
use sui::transfer;
use sui::tx_context::{Self, TxContext};
use settlement_v2::config::{Self, ProtocolConfig};
use settlement_v2::fees::{Self, FeePolicy};

const STATUS_OPEN: u8 = 0;
const STATUS_LOCKED: u8 = 1;
const STATUS_EXECUTING: u8 = 2;
const STATUS_COMPLETED: u8 = 3;
const STATUS_CANCELLED: u8 = 4;

const SIDE_A: u8 = 0;
const SIDE_B: u8 = 1;
const MAX_ITEMS: u64 = 9;

const ENotParticipant: u64 = 0;
const EWrongStatus: u64 = 1;
const EEmptyBasket: u64 = 2;
const ETooMany: u64 = 3;
const EDuplicate: u64 = 4;
const EInvalidType: u64 = 5;
const EItemNotExpected: u64 = 6;
const EAlreadyDeposited: u64 = 7;
const EWrongType: u64 = 8;
const EAmountMismatch: u64 = 9;
const EIncomplete: u64 = 10;
const EDeadlinePassed: u64 = 11;
const EDeadlineNotReached: u64 = 12;
const EFeeTooLow: u64 = 13;
const ENotLocked: u64 = 14;

public struct ExpectedAsset has copy, drop, store {
    addr: address,
    item_type: String,
    amount: u64,
}

public struct ItemRef has copy, drop, store {
    key_seq: u64,
    expected_idx: u64,
    item_id: ID,
    item_type: String,
}

public struct FeeRecipientKey has copy, drop, store {}

public struct Offer has store {
    items: vector<ItemRef>,
    present: vector<bool>,
    seq: u64,
}

public struct TradeSession<phantom FeeCoin> has key {
    id: UID,
    maker: address,
    counterparty: address,
    status: u8,
    a_ready: bool,
    b_ready: bool,
    cancel_a: bool,
    cancel_b: bool,
    expected_a: vector<ExpectedAsset>,
    expected_b: vector<ExpectedAsset>,
    offer_a: Offer,
    offer_b: Offer,
    fee_amount: u64,
    fee_payer: address,
    fee: Balance<FeeCoin>,
    created_ms: u64,
    deadline_ms: u64,
    executed_ms: u64,
    config_version: u64,
}

public struct SettlementTicket {
    session_id: ID,
    remaining_a: u64,
    remaining_b: u64,
    delivered: u64,
}

public struct TradeReceipt has key {
    id: UID,
    session_id: ID,
    role: u8,
    counterparty: address,
    items_given: u64,
    items_received: u64,
    settled_ms: u64,
}

// === Events ===

public struct SessionCreated has copy, drop {
    session_id: ID,
    maker: address,
    counterparty: address,
    fee: u64,
    deadline_ms: u64,
}

public struct Deposited has copy, drop {
    session_id: ID,
    side: u8,
    key_seq: u64,
    item_type: String,
    amount: u64,
}

public struct DepositedWithId has copy, drop {
    session_id: ID,
    side: u8,
    key_seq: u64,
    item_id: ID,
    item_type: String,
    amount: u64,
    owner: address,
}

public struct Withdrawn has copy, drop {
    session_id: ID,
    side: u8,
    key_seq: u64,
    item_type: String,
}

public struct ReadyChanged has copy, drop {
    session_id: ID,
    side: u8,
    ready: bool,
}

public struct SettlementStarted has copy, drop {
    session_id: ID,
    items_a: u64,
    items_b: u64,
}

public struct Delivered has copy, drop {
    session_id: ID,
    side: u8,
    key_seq: u64,
    item_type: String,
}

public struct SettlementCompleted has copy, drop {
    session_id: ID,
    fee: u64,
    executed_ms: u64,
}

public struct CancelRequested has copy, drop {
    session_id: ID,
    side: u8,
}

public struct TradeCancelled has copy, drop {
    session_id: ID,
    reason: u8,
}

public struct TradeExpired has copy, drop {
    session_id: ID,
}

public fun create_session<FeeCoin>(
    config: &ProtocolConfig,
    policy: &FeePolicy,
    counterparty: address,
    ttl_ms: u64,
    expected_a_ids: vector<address>,
    expected_a_types: vector<String>,
    expected_a_amounts: vector<u64>,
    expected_b_ids: vector<address>,
    expected_b_types: vector<String>,
    expected_b_amounts: vector<u64>,
    mut fee_payment: Coin<FeeCoin>,
    clock: &Clock,
    ctx: &mut TxContext,
): ID {
    config::assert_active(config);
    config::assert_ttl(config, ttl_ms);
    let fee_type = std::string::utf8(ascii::into_bytes(type_name::with_defining_ids<FeeCoin>().into_string()));
    let policy_coin = fees::coin_type(policy);
    assert!(fee_type == policy_coin, EFeeTooLow);
    let maker = tx_context::sender(ctx);
    assert!(counterparty != maker, ENotParticipant);
    let session = create_session_core(
        config,
        policy,
        maker,
        counterparty,
        ttl_ms,
        expected_a_ids,
        expected_a_types,
        expected_a_amounts,
        expected_b_ids,
        expected_b_types,
        expected_b_amounts,
        fee_payment,
        clock,
        ctx,
    );
    let session_id = object::id(&session);
    transfer::share_object(session);
    session_id
}

fun build_session_state<FeeCoin>(
    config: &ProtocolConfig,
    maker: address,
    counterparty: address,
    ttl_ms: u64,
    expected_a: vector<ExpectedAsset>,
    expected_b: vector<ExpectedAsset>,
    fee: u64,
    fee_coin: Coin<FeeCoin>,
    now: u64,
    ctx: &mut TxContext,
): TradeSession<FeeCoin> {
    let a_len = vector::length(&expected_a);
    let b_len = vector::length(&expected_b);
    TradeSession<FeeCoin> {
        id: object::new(ctx),
        maker,
        counterparty,
        status: STATUS_OPEN,
        a_ready: false,
        b_ready: false,
        cancel_a: false,
        cancel_b: false,
        expected_a,
        expected_b,
        offer_a: Offer { items: vector[], present: fresh_present(a_len), seq: 0 },
        offer_b: Offer { items: vector[], present: fresh_present(b_len), seq: 0 },
        fee_amount: fee,
        fee_payer: maker,
        fee: coin::into_balance(fee_coin),
        created_ms: now,
        deadline_ms: now + ttl_ms,
        executed_ms: 0,
        config_version: config::version(config),
    }
}

fun take_fee<FeeCoin>(mut fee_payment: Coin<FeeCoin>, fee: u64, maker: address, ctx: &mut TxContext): Coin<FeeCoin> {
    assert!(coin::value(&fee_payment) >= fee, EFeeTooLow);
    let fee_coin = if (fee == 0) {
        coin::zero<FeeCoin>(ctx)
    } else {
        coin::split(&mut fee_payment, fee, ctx)
    };
    if (coin::value(&fee_payment) == 0) {
        coin::destroy_zero(fee_payment);
    } else {
        transfer::public_transfer(fee_payment, maker);
    };
    fee_coin
}

fun attach_fee_recipient<FeeCoin>(session: &mut TradeSession<FeeCoin>, recipient: address) {
    df::add(&mut session.id, FeeRecipientKey {}, recipient);
}

fun create_session_core<FeeCoin>(
    config: &ProtocolConfig,
    policy: &FeePolicy,
    maker: address,
    counterparty: address,
    ttl_ms: u64,
    expected_a_ids: vector<address>,
    expected_a_types: vector<String>,
    expected_a_amounts: vector<u64>,
    expected_b_ids: vector<address>,
    expected_b_types: vector<String>,
    expected_b_amounts: vector<u64>,
    mut fee_payment: Coin<FeeCoin>,
    clock: &Clock,
    ctx: &mut TxContext,
): TradeSession<FeeCoin> {
    let policy_coin = fees::coin_type(policy);
    let expected_a = build_expected(expected_a_ids, expected_a_types, expected_a_amounts);
    let expected_b = build_expected(expected_b_ids, expected_b_types, expected_b_amounts);
    let a_len = vector::length(&expected_a);
    let b_len = vector::length(&expected_b);
    assert_unique(&expected_a);
    assert_unique(&expected_b);
    assert_no_cross_overlap(&expected_a, &expected_b);

    let key = fee_key_for(&expected_a, &expected_b, &policy_coin);
    let cash = cash_total(&expected_a, &policy_coin) + cash_total(&expected_b, &policy_coin);
    let items = item_total(&expected_a) + item_total(&expected_b);
    let fee = fees::quote(policy, key, cash, items);
    let fee_coin = take_fee(fee_payment, fee, maker, ctx);

    let now = clock::timestamp_ms(clock);
    let mut session = build_session_state(
        config,
        maker,
        counterparty,
        ttl_ms,
        expected_a,
        expected_b,
        fee,
        fee_coin,
        now,
        ctx,
    );
    df::add(&mut session.id, FeeRecipientKey {}, config::treasury(config));
    event::emit(SessionCreated {
        session_id: object::id(&session),
        maker,
        counterparty,
        fee,
        deadline_ms: now + ttl_ms,
    });
    session
}

fun register_deposit<FeeCoin>(
    session: &mut TradeSession<FeeCoin>,
    side: u8,
    expected_idx: u64,
    item_id: ID,
    item_type: String,
): u64 {
    assert!(!present_at(session, side, expected_idx), EAlreadyDeposited);
    set_present(session, side, expected_idx, true);
    let seq = next_seq(session, side);
    push_item(session, side, ItemRef { key_seq: seq, expected_idx, item_id, item_type });
    reset_ready(session, side);
    seq
}

public fun deposit<FeeCoin, T: key + store>(
    session: &mut TradeSession<FeeCoin>,
    item: T,
    clock: &Clock,
    ctx: &mut TxContext,
) {
    let sender = tx_context::sender(ctx);
    let side = side_of(session, sender);
    assert!(session.status == STATUS_OPEN, EWrongStatus);
    assert!(clock::timestamp_ms(clock) < session.deadline_ms, EDeadlinePassed);
    let expected = if (side == SIDE_A) &session.expected_a else &session.expected_b;
    let item_id = object::id(&item);
    let item_type = std::string::utf8(ascii::into_bytes(type_name::with_defining_ids<T>().into_string()));
    let idx = expected_index(expected, object::id_to_address(&item_id));
    assert!(expected[idx].amount == 0, EAmountMismatch);
    assert!(expected[idx].item_type == item_type, EWrongType);
    let seq = register_deposit(session, side, idx, item_id, *&item_type);
    dof::add(&mut session.id, ItemKey { side, seq }, item);
    event::emit(Deposited { session_id: object::id(session), side, key_seq: seq, item_type, amount: 0 });
    event::emit(DepositedWithId { session_id: object::id(session), side, key_seq: seq, item_id, item_type, amount: 0, owner: sender });
}

public fun deposit_coin<FeeCoin, T>(
    session: &mut TradeSession<FeeCoin>,
    coin: Coin<T>,
    expected_slot: u64,
    clock: &Clock,
    ctx: &mut TxContext,
) {
    let sender = tx_context::sender(ctx);
    let side = side_of(session, sender);
    assert!(session.status == STATUS_OPEN, EWrongStatus);
    assert!(clock::timestamp_ms(clock) < session.deadline_ms, EDeadlinePassed);
    let expected = if (side == SIDE_A) &session.expected_a else &session.expected_b;
    assert!(expected_slot < vector::length(expected), EItemNotExpected);
    assert!(expected[expected_slot].amount > 0, EAmountMismatch);
    let coin_amount = coin::value(&coin);
    assert!(coin_amount == expected[expected_slot].amount, EAmountMismatch);
    let coin_type = std::string::utf8(ascii::into_bytes(type_name::with_defining_ids<Coin<T>>().into_string()));
    assert!(expected[expected_slot].item_type == coin_type, EWrongType);
    let item_type = std::string::utf8(ascii::into_bytes(type_name::with_defining_ids<Coin<T>>().into_string()));
    let item_id = object::id(&coin);
    let seq = register_deposit(session, side, expected_slot, item_id, *&item_type);
    dof::add(&mut session.id, ItemKey { side, seq }, coin);
    event::emit(Deposited { session_id: object::id(session), side, key_seq: seq, item_type, amount: coin_amount });
    event::emit(DepositedWithId { session_id: object::id(session), side, key_seq: seq, item_id, item_type, amount: coin_amount, owner: sender });
}

public fun withdraw<FeeCoin, T: key + store>(
    session: &mut TradeSession<FeeCoin>,
    key_seq: u64,
    ctx: &mut TxContext,
) {
    let sender = tx_context::sender(ctx);
    let side = side_of(session, sender);
    assert!(session.status == STATUS_OPEN || session.status == STATUS_CANCELLED, EWrongStatus);
    let ref = remove_ref(session, side, key_seq);
    let item: T = dof::remove(&mut session.id, ItemKey { side, seq: key_seq });
    assert!(std::string::utf8(ascii::into_bytes(type_name::with_defining_ids<T>().into_string())) == ref.item_type, EWrongType);
    set_present(session, side, ref.expected_idx, false);
    event::emit(Withdrawn { session_id: object::id(session), side, key_seq, item_type: ref.item_type });
    reset_ready(session, side);
    transfer::public_transfer(item, sender);
}

public fun set_ready<FeeCoin>(session: &mut TradeSession<FeeCoin>, ready: bool, clock: &Clock, ctx: &mut TxContext) {
    let side = side_of(session, tx_context::sender(ctx));
    assert!(session.status == STATUS_OPEN, EWrongStatus);
    assert!(clock::timestamp_ms(clock) < session.deadline_ms, EDeadlinePassed);
    if (ready) {
        let present = if (side == SIDE_A) &session.offer_a.present else &session.offer_b.present;
        let mut i = 0;
        while (i < vector::length(present)) {
            assert!(*vector::borrow(present, i), EIncomplete);
            i = i + 1;
        };
    };
    if (side == SIDE_A) session.a_ready = ready else session.b_ready = ready;
    event::emit(ReadyChanged { session_id: object::id(session), side, ready });
    if (session.a_ready && session.b_ready) {
        session.status = STATUS_LOCKED;
    };
}

public fun begin_swap<FeeCoin>(session: &mut TradeSession<FeeCoin>, clock: &Clock): SettlementTicket {
    assert!(session.status == STATUS_LOCKED, ENotLocked);
    assert!(clock::timestamp_ms(clock) < session.deadline_ms, EDeadlinePassed);
    let remaining_a = vector::length(&session.offer_a.items);
    let remaining_b = vector::length(&session.offer_b.items);
    assert!(remaining_a == vector::length(&session.expected_a), EIncomplete);
    assert!(remaining_b == vector::length(&session.expected_b), EIncomplete);
    session.status = STATUS_EXECUTING;
    event::emit(SettlementStarted { session_id: object::id(session), items_a: remaining_a, items_b: remaining_b });
    SettlementTicket {
        session_id: object::id(session),
        remaining_a,
        remaining_b,
        delivered: 0,
    }
}

fun consume_ticket(ticket: &mut SettlementTicket, side: u8) {
    assert!(side == SIDE_A || side == SIDE_B, ENotParticipant);
    if (side == SIDE_A) {
        assert!(ticket.remaining_a > 0, EIncomplete);
        ticket.remaining_a = ticket.remaining_a - 1;
    } else {
        assert!(ticket.remaining_b > 0, EIncomplete);
        ticket.remaining_b = ticket.remaining_b - 1;
    };
    ticket.delivered = ticket.delivered + 1;
}

public fun take_and_deliver<FeeCoin, T: key + store>(
    session: &mut TradeSession<FeeCoin>,
    ticket: &mut SettlementTicket,
    side: u8,
    key_seq: u64,
    ctx: &mut TxContext,
) {
    assert!(ticket.session_id == object::id(session), EWrongStatus);
    assert!(session.status == STATUS_EXECUTING, EWrongStatus);
    consume_ticket(ticket, side);
    let ref = remove_ref(session, side, key_seq);
    assert!(std::string::utf8(ascii::into_bytes(type_name::with_defining_ids<T>().into_string())) == ref.item_type, EWrongType);
    let item: T = dof::remove(&mut session.id, ItemKey { side, seq: key_seq });
    let recipient = if (side == SIDE_A) session.counterparty else session.maker;
    event::emit(Delivered { session_id: object::id(session), side, key_seq, item_type: ref.item_type });
    transfer::public_transfer(item, recipient);
    let _ = ctx;
}

public fun settle<FeeCoin>(
    session: &mut TradeSession<FeeCoin>,
    ticket: SettlementTicket,
    config: &ProtocolConfig,
    clock: &Clock,
    ctx: &mut TxContext,
) {
    assert!(ticket.session_id == object::id(session), EWrongStatus);
    assert!(session.status == STATUS_EXECUTING, EWrongStatus);
    assert!(ticket.remaining_a == 0 && ticket.remaining_b == 0, EIncomplete);
    assert!(vector::length(&session.offer_a.items) == 0, EIncomplete);
    assert!(vector::length(&session.offer_b.items) == 0, EIncomplete);

    let SettlementTicket { .. } = ticket;
    session.status = STATUS_COMPLETED;
    session.a_ready = false;
    session.b_ready = false;
    session.executed_ms = clock::timestamp_ms(clock);

    let recipient = if (df::exists(&session.id, FeeRecipientKey {})) {
        df::remove(&mut session.id, FeeRecipientKey {})
    } else {
        // Sessions created before the recipient snapshot fall back safely.
        config::treasury(config)
    };
    let fee = balance::withdraw_all(&mut session.fee);
    let fee_value = balance::value(&fee);
    event::emit(SettlementCompleted { session_id: object::id(session), fee: fee_value, executed_ms: session.executed_ms });
    if (fee_value > 0) {
        transfer::public_transfer(coin::from_balance(fee, ctx), recipient);
    } else {
        balance::destroy_zero(fee);
    };

    let gave_a = vector::length(&session.expected_a);
    let gave_b = vector::length(&session.expected_b);
    transfer::transfer(TradeReceipt {
        id: object::new(ctx),
        session_id: object::id(session),
        role: SIDE_A,
        counterparty: session.counterparty,
        items_given: gave_a,
        items_received: gave_b,
        settled_ms: session.executed_ms,
    }, session.maker);
    transfer::transfer(TradeReceipt {
        id: object::new(ctx),
        session_id: object::id(session),
        role: SIDE_B,
        counterparty: session.maker,
        items_given: gave_b,
        items_received: gave_a,
        settled_ms: session.executed_ms,
    }, session.counterparty);
}

public fun cancel<FeeCoin>(session: &mut TradeSession<FeeCoin>, ctx: &mut TxContext) {
    let sender = tx_context::sender(ctx);
    let _ = side_of(session, sender);
    assert!(session.status == STATUS_OPEN, EWrongStatus);
    let _ = refund_fee(session, ctx);
    session.status = STATUS_CANCELLED;
    session.a_ready = false;
    session.b_ready = false;
    event::emit(TradeCancelled { session_id: object::id(session), reason: 1 });
}

public fun approve_cancel<FeeCoin>(session: &mut TradeSession<FeeCoin>, ctx: &mut TxContext) {
    let sender = tx_context::sender(ctx);
    let side = side_of(session, sender);
    assert!(session.status == STATUS_LOCKED, EWrongStatus);
    if (side == SIDE_A) session.cancel_a = true else session.cancel_b = true;
    event::emit(CancelRequested { session_id: object::id(session), side });
    if (session.cancel_a && session.cancel_b) {
        let _ = refund_fee(session, ctx);
        session.status = STATUS_CANCELLED;
        session.a_ready = false;
        session.b_ready = false;
        event::emit(TradeCancelled { session_id: object::id(session), reason: 2 });
    };
}

public fun expire<FeeCoin>(session: &mut TradeSession<FeeCoin>, clock: &Clock, ctx: &mut TxContext) {
    assert!(session.status == STATUS_OPEN || session.status == STATUS_LOCKED, EWrongStatus);
    assert!(clock::timestamp_ms(clock) >= session.deadline_ms, EDeadlineNotReached);
    let _ = tx_context::sender(ctx); // any caller allowed after deadline
    let _ = refund_fee(session, ctx);
    session.status = STATUS_CANCELLED;
    session.a_ready = false;
    session.b_ready = false;
    event::emit(TradeExpired { session_id: object::id(session) });
}

// === Views ===

public fun status<FeeCoin>(session: &TradeSession<FeeCoin>): u8 { session.status }
public fun fee_amount<FeeCoin>(session: &TradeSession<FeeCoin>): u64 { session.fee_amount }
public fun deadline_ms<FeeCoin>(session: &TradeSession<FeeCoin>): u64 { session.deadline_ms }
public fun maker<FeeCoin>(session: &TradeSession<FeeCoin>): address { session.maker }
public fun counterparty<FeeCoin>(session: &TradeSession<FeeCoin>): address { session.counterparty }
public fun cancel_approved<FeeCoin>(session: &TradeSession<FeeCoin>): bool { session.cancel_a && session.cancel_b }

// === Internal ===

public struct ItemKey has copy, drop, store { side: u8, seq: u64 }

fun side_of<FeeCoin>(session: &TradeSession<FeeCoin>, addr: address): u8 {
    if (addr == session.maker) SIDE_A
    else if (addr == session.counterparty) SIDE_B
    else abort ENotParticipant
}

fun build_expected(ids: vector<address>, types: vector<String>, amounts: vector<u64>): vector<ExpectedAsset> {
    let n = vector::length(&ids);
    assert!(n == vector::length(&types) && n == vector::length(&amounts), EInvalidType);
    assert!(n > 0, EEmptyBasket);
    assert!(n <= MAX_ITEMS, ETooMany);
    let mut out = vector[];
    let mut i = 0;
    while (i < n) {
        let item_type = *vector::borrow(&types, i);
        let amount = *vector::borrow(&amounts, i);
        assert!(!string::is_empty(&item_type), EInvalidType);
        if (amount == 0) {
            // A coin is not an object item: zero-amount coin slots could bypass
            // the exact `deposit_coin` amount check.
            assert!(!type_is_coin(&item_type), EInvalidType);
        } else {
            assert!(type_is_coin(&item_type), EInvalidType);
        };
        vector::push_back(&mut out, ExpectedAsset {
            addr: *vector::borrow(&ids, i),
            item_type,
            amount,
        });
        i = i + 1;
    };
    out
}

fun type_is_coin(t: &String): bool {
    let s = *t;
    let marker = b"::coin::Coin<".to_string();
    string::is_empty(&s) == false && string::index_of(&s, &marker) < string::length(&s)
}

fun fresh_present(n: u64): vector<bool> {
    let mut out = vector[];
    let mut i = 0;
    while (i < n) { vector::push_back(&mut out, false); i = i + 1; };
    out
}

fun assert_unique(items: &vector<ExpectedAsset>) {
    let n = vector::length(items);
    let mut i = 0;
    while (i < n) {
        let a = vector::borrow(items, i);
        if (a.addr != @0x0) {
            let mut j = i + 1;
            while (j < n) {
                let b = vector::borrow(items, j);
                assert!(b.addr == @0x0 || a.addr != b.addr, EDuplicate);
                j = j + 1;
            };
        };
        i = i + 1;
    };
}

fun assert_no_cross_overlap(a: &vector<ExpectedAsset>, b: &vector<ExpectedAsset>) {
    let mut i = 0;
    while (i < vector::length(a)) {
        let x = vector::borrow(a, i);
        if (x.addr != @0x0) {
            let mut j = 0;
            while (j < vector::length(b)) {
                let y = vector::borrow(b, j);
                assert!(y.addr == @0x0 || x.addr != y.addr, EDuplicate);
                j = j + 1;
            };
        };
        i = i + 1;
    };
}

fun fee_key_kind_flags(has_slab: bool, has_sns: bool, cash: u64): u8 {
    if (has_slab) 0 else if (has_sns) 1 else if (cash > 0) 2 else 3
}

fun fee_key_kind(a: &vector<ExpectedAsset>, b: &vector<ExpectedAsset>, cash_type: &String): u8 {
    let mut has_slab = false;
    let mut has_sns = false;
    let mut cash = 0;
    for_each_type(a, &mut has_slab, &mut has_sns, &mut cash, cash_type);
    for_each_type(b, &mut has_slab, &mut has_sns, &mut cash, cash_type);
    fee_key_kind_flags(has_slab, has_sns, cash)
}

fun fee_key_for(a: &vector<ExpectedAsset>, b: &vector<ExpectedAsset>, cash_type: &String): String {
    let kind = fee_key_kind(a, b, cash_type);
    if (kind == 0) b"slab".to_string()
    else if (kind == 1) b"sns".to_string()
    else if (kind == 2) b"default".to_string()
    else b"barter".to_string()
}

fun for_each_type(items: &vector<ExpectedAsset>, has_slab: &mut bool, has_sns: &mut bool, cash: &mut u64, cash_type: &String) {
    let mut i = 0;
    while (i < vector::length(items)) {
        let item = vector::borrow(items, i);
        if (has_exact_module(&item.item_type, b"::slab::Slab<")) *has_slab = true;
        if (has_exact_module(&item.item_type, b"::suins::")) *has_sns = true;
        if (item.amount > 0 && cash_matches(&item.item_type, cash_type)) *cash = *cash + item.amount;
        i = i + 1;
    };
}

fun cash_matches(item_type: &String, cash_type: &String): bool {
    // item_type is `Coin<T>`; cash_type is the inner `T`. Exact inner match,
    // not a substring: the suffix must be `>` immediately after T.
    let marker = b"::coin::Coin<".to_string();
    let marker_at = string::index_of(item_type, &marker);
    if (marker_at >= string::length(item_type)) return false;
    let inner_at = marker_at + string::length(&marker);
    let expected_len = inner_at + string::length(cash_type) + 1;
    if (expected_len != string::length(item_type)) return false;
    string::sub_string(item_type, inner_at, inner_at + string::length(cash_type)) == *cash_type
}

fun has_exact_module(item_type: &String, marker: vector<u8>): bool {
    let text = *item_type;
    let at = string::index_of(&text, &marker.to_string());
    if (at >= string::length(&text)) return false;
    // The marker must start at the first module delimiter, not anywhere in a
    // nested type argument or a spoofed package/module name.
    at == string::index_of(&text, &b"::".to_string())
}

fun cash_total(items: &vector<ExpectedAsset>, cash_type: &String): u64 {
    let mut total = 0;
    let mut i = 0;
    while (i < vector::length(items)) {
        let item = vector::borrow(items, i);
        if (cash_matches(&item.item_type, cash_type)) total = total + item.amount;
        i = i + 1;
    };
    total
}

fun item_total(items: &vector<ExpectedAsset>): u64 {
    let mut total = 0;
    let mut i = 0;
    while (i < vector::length(items)) {
        if (vector::borrow(items, i).amount == 0) total = total + 1;
        i = i + 1;
    };
    total
}

fun expected_index(items: &vector<ExpectedAsset>, addr: address): u64 {
    let mut i = 0;
    while (i < vector::length(items)) {
        if (vector::borrow(items, i).addr == addr) return i;
        i = i + 1;
    };
    abort EItemNotExpected
}

// Access helpers keep the public API small.
fun present_at<FeeCoin>(session: &TradeSession<FeeCoin>, side: u8, idx: u64): bool {
    let offer = if (side == SIDE_A) &session.offer_a else &session.offer_b;
    *vector::borrow(&offer.present, idx)
}

fun set_present<FeeCoin>(session: &mut TradeSession<FeeCoin>, side: u8, idx: u64, value: bool) {
    let offer = if (side == SIDE_A) &mut session.offer_a else &mut session.offer_b;
    *vector::borrow_mut(&mut offer.present, idx) = value;
}

fun next_seq<FeeCoin>(session: &mut TradeSession<FeeCoin>, side: u8): u64 {
    let offer = if (side == SIDE_A) &mut session.offer_a else &mut session.offer_b;
    let seq = offer.seq;
    offer.seq = seq + 1;
    seq
}

fun push_item<FeeCoin>(session: &mut TradeSession<FeeCoin>, side: u8, ref: ItemRef) {
    let offer = if (side == SIDE_A) &mut session.offer_a else &mut session.offer_b;
    vector::push_back(&mut offer.items, ref);
}


fun remove_ref<FeeCoin>(session: &mut TradeSession<FeeCoin>, side: u8, key_seq: u64): ItemRef {
    let offer = if (side == SIDE_A) &mut session.offer_a else &mut session.offer_b;
    if (vector::length(&offer.items) == 1) {
        let only = *vector::borrow(&offer.items, 0);
        if (only.key_seq == key_seq) return vector::remove(&mut offer.items, 0);
        abort EItemNotExpected
    };
    let mut i = 0;
    while (i < vector::length(&offer.items)) {
        if (vector::borrow(&offer.items, i).key_seq == key_seq) {
            return vector::remove(&mut offer.items, i)
        };
        i = i + 1;
    };
    abort EItemNotExpected
}

fun reset_ready<FeeCoin>(session: &mut TradeSession<FeeCoin>, side: u8) {
    // Only the side whose basket changed loses readiness. Resetting both
    // lets a late deposit silently un-ready the counterparty, which can make
    // settlement abort after both users believe they are ready.
    if (side == SIDE_A) session.a_ready = false else session.b_ready = false;
}

fun refund_fee<FeeCoin>(session: &mut TradeSession<FeeCoin>, ctx: &mut TxContext): u64 {
    let fee = balance::withdraw_all(&mut session.fee);
    let value = balance::value(&fee);
    if (value > 0) {
        transfer::public_transfer(coin::from_balance(fee, ctx), session.fee_payer);
    } else {
        balance::destroy_zero(fee);
    };
    value
}

#[test_only]
public fun test_expected(ids: vector<address>, types: vector<String>, amounts: vector<u64>): vector<ExpectedAsset> {
    build_expected(ids, types, amounts)
}

// === Spec-only lifecycle fixtures ===

#[test_only]
public fun test_ready<FeeCoin>(session: &TradeSession<FeeCoin>, side: u8): bool {
    if (side == SIDE_A) session.a_ready else session.b_ready
}

#[test_only]
public fun test_offer_len<FeeCoin>(session: &TradeSession<FeeCoin>, side: u8): u64 {
    let offer = if (side == SIDE_A) &session.offer_a else &session.offer_b;
    vector::length(&offer.items)
}

#[test_only]
public fun test_present<FeeCoin>(session: &TradeSession<FeeCoin>, side: u8, idx: u64): bool {
    present_at(session, side, idx)
}

#[test_only]
public fun test_fee_balance<FeeCoin>(session: &TradeSession<FeeCoin>): u64 {
    balance::value(&session.fee)
}

#[test_only]
public fun spec_empty_session(clock: &Clock, ctx: &mut TxContext, status: u8, deadline_ms: u64): TradeSession<sui::sui::SUI> {
    TradeSession<sui::sui::SUI> {
        id: object::new(ctx),
        maker: tx_context::sender(ctx),
        counterparty: @0xB,
        status,
        a_ready: false,
        b_ready: false,
        cancel_a: false,
        cancel_b: false,
        expected_a: vector[],
        expected_b: vector[],
        offer_a: Offer { items: vector[], present: vector[], seq: 0 },
        offer_b: Offer { items: vector[], present: vector[], seq: 0 },
        fee_amount: 0,
        fee_payer: tx_context::sender(ctx),
        fee: balance::zero<sui::sui::SUI>(),
        created_ms: clock::timestamp_ms(clock),
        deadline_ms,
        executed_ms: 0,
        config_version: 1,
    }
}

#[test_only]
public fun spec_begin_session(clock: &Clock, ctx: &mut TxContext): TradeSession<sui::sui::SUI> {
    TradeSession<sui::sui::SUI> {
        id: object::new(ctx),
        maker: tx_context::sender(ctx),
        counterparty: @0xB,
        status: STATUS_LOCKED,
        a_ready: true,
        b_ready: true,
        cancel_a: false,
        cancel_b: false,
        expected_a: vector[],
        expected_b: vector[],
        offer_a: Offer { items: vector[], present: vector[], seq: 0 },
        offer_b: Offer { items: vector[], present: vector[], seq: 0 },
        fee_amount: 0,
        fee_payer: tx_context::sender(ctx),
        fee: balance::zero<sui::sui::SUI>(),
        created_ms: clock::timestamp_ms(clock),
        deadline_ms: clock::timestamp_ms(clock) + 1_000_000,
        executed_ms: 0,
        config_version: 1,
    }
}
#[test_only]
public fun spec_ready_session(clock: &Clock, ctx: &mut TxContext): TradeSession<sui::sui::SUI> {
    TradeSession<sui::sui::SUI> {
        id: object::new(ctx),
        maker: tx_context::sender(ctx),
        counterparty: @0xB,
        status: STATUS_OPEN,
        a_ready: false,
        b_ready: true,
        cancel_a: false,
        cancel_b: false,
        expected_a: vector[],
        expected_b: vector[],
        offer_a: Offer { items: vector[], present: vector[], seq: 0 },
        offer_b: Offer { items: vector[], present: vector[], seq: 0 },
        fee_amount: 0,
        fee_payer: tx_context::sender(ctx),
        fee: balance::zero<sui::sui::SUI>(),
        created_ms: clock::timestamp_ms(clock),
        deadline_ms: clock::timestamp_ms(clock) + 1_000_000,
        executed_ms: 0,
        config_version: 1,
    }
}

#[test_only]
public fun spec_ticket(state: &TradeSession<sui::sui::SUI>): SettlementTicket {
    SettlementTicket { session_id: object::id(state), remaining_a: 0, remaining_b: 0, delivered: 0 }
}

#[test_only]
public fun spec_consume_ticket(ticket: SettlementTicket) {
    let SettlementTicket { .. } = ticket;
}

#[test_only]
public fun spec_fee_recipient_absent(session: &TradeSession<sui::sui::SUI>): bool {
    !df::exists(&session.id, FeeRecipientKey {})
}

#[test_only]
public fun spec_add_fee_recipient(session: &mut TradeSession<sui::sui::SUI>, recipient: address) {
    df::add(&mut session.id, FeeRecipientKey {}, recipient);
}

// === Deposit/delivery spec fixtures ===

#[test_only]
public struct SpecItem has key, store { id: UID }

#[test_only]
public fun spec_item(clock: &Clock, ctx: &mut TxContext): SpecItem {
    let _ = clock;
    SpecItem { id: object::new(ctx) }
}

#[test_only]
public fun spec_deposit_session(item: &SpecItem, item_type: String, clock: &Clock, ctx: &mut TxContext): TradeSession<sui::sui::SUI> {
    TradeSession<sui::sui::SUI> {
        id: object::new(ctx),
        maker: tx_context::sender(ctx),
        counterparty: @0xB,
        status: STATUS_OPEN,
        a_ready: false,
        b_ready: false,
        cancel_a: false,
        cancel_b: false,
        expected_a: vector[ExpectedAsset { addr: object::id_to_address(&object::id(item)), item_type: *&item_type, amount: 0 }],
        expected_b: vector[],
        offer_a: Offer { items: vector[], present: vector[false], seq: 0 },
        offer_b: Offer { items: vector[], present: vector[], seq: 0 },
        fee_amount: 0,
        fee_payer: tx_context::sender(ctx),
        fee: balance::zero<sui::sui::SUI>(),
        created_ms: clock::timestamp_ms(clock),
        deadline_ms: clock::timestamp_ms(clock) + 1_000_000,
        executed_ms: 0,
        config_version: 1,
    }
}

#[test_only]
public fun spec_can_deposit(session: &TradeSession<sui::sui::SUI>, side: u8, idx: u64): bool {
    !present_at(session, side, idx)
}

#[test_only]
public fun spec_ticket_one(state: &TradeSession<sui::sui::SUI>): SettlementTicket {
    SettlementTicket { session_id: object::id(state), remaining_a: 1, remaining_b: 0, delivered: 0 }
}

#[test_only]
public fun spec_delivery_session(item: SpecItem, item_type: String, clock: &Clock, ctx: &mut TxContext): TradeSession<sui::sui::SUI> {
    let item_id = object::id(&item);
    let mut session = TradeSession<sui::sui::SUI> {
        id: object::new(ctx),
        maker: tx_context::sender(ctx),
        counterparty: @0xB,
        status: STATUS_EXECUTING,
        a_ready: false,
        b_ready: false,
        cancel_a: false,
        cancel_b: false,
        expected_a: vector[ExpectedAsset { addr: object::id_to_address(&item_id), item_type: *&item_type, amount: 0 }],
        expected_b: vector[],
        offer_a: Offer { items: vector[ItemRef { key_seq: 0, expected_idx: 0, item_id, item_type: *&item_type }], present: vector[true], seq: 1 },
        offer_b: Offer { items: vector[], present: vector[], seq: 0 },
        fee_amount: 0,
        fee_payer: tx_context::sender(ctx),
        fee: balance::zero<sui::sui::SUI>(),
        created_ms: clock::timestamp_ms(clock),
        deadline_ms: clock::timestamp_ms(clock) + 1_000_000,
        executed_ms: 0,
        config_version: 1,
    };
    dof::add(&mut session.id, ItemKey { side: SIDE_A, seq: 0 }, item);
    session
}

#[test_only]
public fun spec_register(session: &mut TradeSession<sui::sui::SUI>, side: u8, idx: u64, item_type: String) {
    register_deposit(session, side, idx, object::id_from_address(@0xA), item_type);
}

#[test_only]
public fun spec_deliver(session: &mut TradeSession<sui::sui::SUI>, ticket: &mut SettlementTicket, side: u8, key_seq: u64): u64 {
    consume_ticket(ticket, side);
    let _ = remove_ref(session, side, key_seq);
    test_ticket_remaining(ticket, side)
}

#[test_only]
public fun spec_consume_item(item: SpecItem) {
    let SpecItem { id } = item;
    object::delete(id);
}

#[test_only]
public fun test_ticket_remaining(ticket: &SettlementTicket, side: u8): u64 {
    if (side == SIDE_A) ticket.remaining_a else ticket.remaining_b
}

#[test_only]
public fun spec_fee_session(clock: &Clock, ctx: &mut TxContext, fee_value: u64): TradeSession<sui::sui::SUI> {
    TradeSession<sui::sui::SUI> {
        id: object::new(ctx),
        maker: tx_context::sender(ctx),
        counterparty: @0xB,
        status: STATUS_EXECUTING,
        a_ready: false,
        b_ready: false,
        cancel_a: false,
        cancel_b: false,
        expected_a: vector[],
        expected_b: vector[],
        offer_a: Offer { items: vector[], present: vector[], seq: 0 },
        offer_b: Offer { items: vector[], present: vector[], seq: 0 },
        fee_amount: fee_value,
        fee_payer: tx_context::sender(ctx),
        fee: balance::create_for_testing<sui::sui::SUI>(fee_value),
        created_ms: clock::timestamp_ms(clock),
        deadline_ms: clock::timestamp_ms(clock) + 1_000_000,
        executed_ms: 0,
        config_version: 1,
    }
}

#[test_only]
public fun spec_fee_open_session(clock: &Clock, ctx: &mut TxContext, status: u8, deadline_ms: u64, fee_value: u64): TradeSession<sui::sui::SUI> {
    TradeSession<sui::sui::SUI> {
        id: object::new(ctx),
        maker: tx_context::sender(ctx),
        counterparty: @0xB,
        status,
        a_ready: false,
        b_ready: false,
        cancel_a: false,
        cancel_b: false,
        expected_a: vector[],
        expected_b: vector[],
        offer_a: Offer { items: vector[], present: vector[], seq: 0 },
        offer_b: Offer { items: vector[], present: vector[], seq: 0 },
        fee_amount: fee_value,
        fee_payer: tx_context::sender(ctx),
        fee: balance::create_for_testing<sui::sui::SUI>(fee_value),
        created_ms: clock::timestamp_ms(clock),
        deadline_ms,
        executed_ms: 0,
        config_version: 1,
    }
}

#[test_only]
public fun spec_delivery_pair_session(a: SpecItem, b: SpecItem, item_type: String, clock: &Clock, ctx: &mut TxContext): TradeSession<sui::sui::SUI> {
    let a_id = object::id(&a);
    let b_id = object::id(&b);
    let state = TradeSession<sui::sui::SUI> {
        id: object::new(ctx),
        maker: tx_context::sender(ctx),
        counterparty: @0xB,
        status: STATUS_EXECUTING,
        a_ready: false,
        b_ready: false,
        cancel_a: false,
        cancel_b: false,
        expected_a: vector[ExpectedAsset { addr: object::id_to_address(&a_id), item_type, amount: 0 }],
        expected_b: vector[ExpectedAsset { addr: object::id_to_address(&b_id), item_type, amount: 0 }],
        offer_a: Offer { items: vector[ItemRef { key_seq: 0, expected_idx: 0, item_id: a_id, item_type }], present: vector[true], seq: 1 },
        offer_b: Offer { items: vector[ItemRef { key_seq: 0, expected_idx: 0, item_id: b_id, item_type }], present: vector[true], seq: 1 },
        fee_amount: 0,
        fee_payer: tx_context::sender(ctx),
        fee: balance::zero<sui::sui::SUI>(),
        created_ms: clock::timestamp_ms(clock),
        deadline_ms: clock::timestamp_ms(clock) + 1_000_000,
        executed_ms: 0,
        config_version: 1,
    };
    spec_consume_pair_items(a, b);
    state
}

#[test_only]
public fun spec_ticket_pair(state: &TradeSession<sui::sui::SUI>): SettlementTicket {
    SettlementTicket { session_id: object::id(state), remaining_a: 1, remaining_b: 1, delivered: 0 }
}

#[test_only]
public fun spec_consume_pair_items(a: SpecItem, b: SpecItem) {
    let SpecItem { id: a_id } = a;
    let SpecItem { id: b_id } = b;
    object::delete(a_id);
    object::delete(b_id);
}




#[test_only]
public fun spec_refund_fee(session: &mut TradeSession<sui::sui::SUI>, ctx: &mut TxContext): u64 {
    refund_fee(session, ctx)
}



#[test_only]
public fun test_expected_len<FeeCoin>(session: &TradeSession<FeeCoin>, side: u8): u64 {
    let expected = if (side == SIDE_A) &session.expected_a else &session.expected_b;
    vector::length(expected)
}

#[test_only]
public fun spec_type_is_coin(t: &String): bool {
    type_is_coin(t)
}

#[test_only]
public fun spec_create_session(config: &ProtocolConfig, policy: &FeePolicy, type_a: String, type_b: String, clock: &Clock, ctx: &mut TxContext): TradeSession<sui::sui::SUI> {
    let fee_payment = coin::mint_for_testing<sui::sui::SUI>(100_000, ctx);
    create_session_core<sui::sui::SUI>(
        config,
        policy,
        tx_context::sender(ctx),
        @0xB,
        1_000_000,
        vector[@0xA],
        vector[type_a],
        vector[0],
        vector[@0xB],
        vector[type_b],
        vector[0],
        fee_payment,
        clock,
        ctx,
    )
}

#[test_only]
public fun spec_fee_key_flags(has_slab: bool, has_sns: bool, cash: u64): u8 {
    fee_key_kind_flags(has_slab, has_sns, cash)
}

#[test_only]
public fun spec_build_session(config: &ProtocolConfig, type_a: String, type_b: String, now: u64, ctx: &mut TxContext): TradeSession<sui::sui::SUI> {
    build_session_state<sui::sui::SUI>(
        config,
        tx_context::sender(ctx),
        @0xB,
        1_000_000,
        vector[ExpectedAsset { addr: @0xA, item_type: type_a, amount: 0 }],
        vector[ExpectedAsset { addr: @0xB, item_type: type_b, amount: 0 }],
        0,
        coin::zero<sui::sui::SUI>(ctx),
        now,
        ctx,
    )
}

#[test_only]
public fun spec_nine_session(item_type: String, clock: &Clock, ctx: &mut TxContext): TradeSession<sui::sui::SUI> {
    let a0 = ItemRef { key_seq: 0, expected_idx: 0, item_id: object::id_from_address(@0xA), item_type };
    let b0 = ItemRef { key_seq: 0, expected_idx: 0, item_id: object::id_from_address(@0xB), item_type };
    let a1 = ItemRef { key_seq: 1, expected_idx: 1, item_id: object::id_from_address(@0xA), item_type };
    let b1 = ItemRef { key_seq: 1, expected_idx: 1, item_id: object::id_from_address(@0xB), item_type };
    let a2 = ItemRef { key_seq: 2, expected_idx: 2, item_id: object::id_from_address(@0xA), item_type };
    let b2 = ItemRef { key_seq: 2, expected_idx: 2, item_id: object::id_from_address(@0xB), item_type };
    let a3 = ItemRef { key_seq: 3, expected_idx: 3, item_id: object::id_from_address(@0xA), item_type };
    let b3 = ItemRef { key_seq: 3, expected_idx: 3, item_id: object::id_from_address(@0xB), item_type };
    let a4 = ItemRef { key_seq: 4, expected_idx: 4, item_id: object::id_from_address(@0xA), item_type };
    let b4 = ItemRef { key_seq: 4, expected_idx: 4, item_id: object::id_from_address(@0xB), item_type };
    let a5 = ItemRef { key_seq: 5, expected_idx: 5, item_id: object::id_from_address(@0xA), item_type };
    let b5 = ItemRef { key_seq: 5, expected_idx: 5, item_id: object::id_from_address(@0xB), item_type };
    let a6 = ItemRef { key_seq: 6, expected_idx: 6, item_id: object::id_from_address(@0xA), item_type };
    let b6 = ItemRef { key_seq: 6, expected_idx: 6, item_id: object::id_from_address(@0xB), item_type };
    let a7 = ItemRef { key_seq: 7, expected_idx: 7, item_id: object::id_from_address(@0xA), item_type };
    let b7 = ItemRef { key_seq: 7, expected_idx: 7, item_id: object::id_from_address(@0xB), item_type };
    let a8 = ItemRef { key_seq: 8, expected_idx: 8, item_id: object::id_from_address(@0xA), item_type };
    let b8 = ItemRef { key_seq: 8, expected_idx: 8, item_id: object::id_from_address(@0xB), item_type };
    let e0 = ExpectedAsset { addr: @0xA, item_type, amount: 0 };
    let f0 = ExpectedAsset { addr: @0xB, item_type, amount: 0 };
    TradeSession<sui::sui::SUI> {
        id: object::new(ctx),
        maker: tx_context::sender(ctx),
        counterparty: @0xB,
        status: STATUS_EXECUTING,
        a_ready: false,
        b_ready: false,
        cancel_a: false,
        cancel_b: false,
        expected_a: vector[e0, e0, e0, e0, e0, e0, e0, e0, e0],
        expected_b: vector[f0, f0, f0, f0, f0, f0, f0, f0, f0],
        offer_a: Offer { items: vector[a0, a1, a2, a3, a4, a5, a6, a7, a8], present: vector[true, true, true, true, true, true, true, true, true], seq: 9 },
        offer_b: Offer { items: vector[b0, b1, b2, b3, b4, b5, b6, b7, b8], present: vector[true, true, true, true, true, true, true, true, true], seq: 9 },
        fee_amount: 0,
        fee_payer: tx_context::sender(ctx),
        fee: balance::zero<sui::sui::SUI>(),
        created_ms: clock::timestamp_ms(clock),
        deadline_ms: clock::timestamp_ms(clock) + 1_000_000,
        executed_ms: 0,
        config_version: 1,
    }
}

#[test_only]
public fun spec_ticket_nine(state: &TradeSession<sui::sui::SUI>): SettlementTicket {
    SettlementTicket { session_id: object::id(state), remaining_a: 9, remaining_b: 9, delivered: 0 }
}

#[test_only]
public fun spec_deliver_head(session: &mut TradeSession<sui::sui::SUI>, ticket: &mut SettlementTicket, side: u8): u64 {
    consume_ticket(ticket, side);
    let offer = if (side == SIDE_A) &mut session.offer_a else &mut session.offer_b;
    let _ = vector::remove(&mut offer.items, 0);
    vector::length(&offer.items)
}

#[test_only]
public fun spec_build_session_fee(config: &ProtocolConfig, now: u64, ctx: &mut TxContext): TradeSession<sui::sui::SUI> {
    build_session_state<sui::sui::SUI>(
        config,
        tx_context::sender(ctx),
        @0xB,
        1_000_000,
        vector[],
        vector[],
        50_000,
        balance::create_for_testing<sui::sui::SUI>(50_000).into_coin(ctx),
        now,
        ctx,
    )
}


#[test_only]
public fun spec_attach_fee_recipient(session: &mut TradeSession<sui::sui::SUI>, recipient: address) {
    attach_fee_recipient(session, recipient);
}

#[test_only]
public fun spec_three_session(item_type: String, clock: &Clock, ctx: &mut TxContext): TradeSession<sui::sui::SUI> {
    let a0 = ItemRef { key_seq: 0, expected_idx: 0, item_id: object::id_from_address(@0xA), item_type };
    let a1 = ItemRef { key_seq: 1, expected_idx: 1, item_id: object::id_from_address(@0xA), item_type };
    let a2 = ItemRef { key_seq: 2, expected_idx: 2, item_id: object::id_from_address(@0xA), item_type };
    let b0 = ItemRef { key_seq: 0, expected_idx: 0, item_id: object::id_from_address(@0xB), item_type };
    let b1 = ItemRef { key_seq: 1, expected_idx: 1, item_id: object::id_from_address(@0xB), item_type };
    let b2 = ItemRef { key_seq: 2, expected_idx: 2, item_id: object::id_from_address(@0xB), item_type };
    let e0 = ExpectedAsset { addr: @0xA, item_type, amount: 0 };
    let f0 = ExpectedAsset { addr: @0xB, item_type, amount: 0 };
    TradeSession<sui::sui::SUI> {
        id: object::new(ctx),
        maker: tx_context::sender(ctx),
        counterparty: @0xB,
        status: STATUS_EXECUTING,
        a_ready: false,
        b_ready: false,
        cancel_a: false,
        cancel_b: false,
        expected_a: vector[e0, e0, e0],
        expected_b: vector[f0, f0, f0],
        offer_a: Offer { items: vector[a0, a1, a2], present: vector[true, true, true], seq: 3 },
        offer_b: Offer { items: vector[b0, b1, b2], present: vector[true, true, true], seq: 3 },
        fee_amount: 0,
        fee_payer: tx_context::sender(ctx),
        fee: balance::zero<sui::sui::SUI>(),
        created_ms: clock::timestamp_ms(clock),
        deadline_ms: clock::timestamp_ms(clock) + 1_000_000,
        executed_ms: 0,
        config_version: 1,
    }
}

#[test_only]
public fun spec_ticket_three(state: &TradeSession<sui::sui::SUI>): SettlementTicket {
    SettlementTicket { session_id: object::id(state), remaining_a: 3, remaining_b: 3, delivered: 0 }
}


#[test_only]
public fun spec_take_fee(amount: u64, fee: u64, ctx: &mut TxContext): (Coin<sui::sui::SUI>, u64) {
    let coin = coin::mint_for_testing<sui::sui::SUI>(amount, ctx);
    let result = take_fee(coin, fee, tx_context::sender(ctx), ctx);
    let value = coin::value(&result);
    (result, value)
}
