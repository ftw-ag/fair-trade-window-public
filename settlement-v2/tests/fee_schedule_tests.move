#[test_only]
module settlement_v2::fee_schedule_tests;

use settlement_v2::fees;

#[test]
fun fee_is_flat_through_five_hundred() {
    let rule = fees::new_rule(10, 0, 250_000, 2_000_000_000_000, true);
    assert!(fees::quote_rule(&rule, 100_000_000, 0) == 250_000, 1);
    assert!(fees::quote_rule(&rule, 500_000_000, 0) == 250_000, 2);
}

#[test]
fun fee_is_marginal_above_five_hundred() {
    let rule = fees::new_rule(10, 0, 250_000, 2_000_000_000_000, true);
    assert!(fees::quote_rule(&rule, 5_000_000_000, 0) == 4_750_000, 3);
    assert!(fees::quote_rule(&rule, 1_000_000_000_000, 0) == 999_750_000, 4);
}

#[test]
fun fee_hits_cap() {
    let rule = fees::new_rule(10, 0, 250_000, 2_000_000_000_000, true);
    assert!(fees::quote_rule(&rule, 20_000_000_000_000_000, 0) == 2_000_000_000_000, 5);
}

#[test]
fun extreme_values_do_not_abort() {
    let rule = fees::new_rule(1_000, 1_000_000_000, 18_446_744_073_709_551_615, 18_446_744_073_709_551_615, true);
    let fee = fees::quote_rule(&rule, 18_446_744_073_709_551_615, 1_000);
    assert!(fee == 18_446_744_073_709_551_615, 6);
}
