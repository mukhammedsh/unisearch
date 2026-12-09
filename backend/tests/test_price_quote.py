import unittest
from unittest.mock import patch

from app.services import price_quote

CONVERT = "app.services.currency.convert"


def doubled(amount: float, source: str, target: str) -> float:
    return amount * 2


class AmountUsdTests(unittest.TestCase):
    def test_usd_amount_is_returned_without_conversion(self):
        with patch(CONVERT) as convert:
            self.assertEqual(38440.0, price_quote.amount_usd(38440, "usd"))
        convert.assert_not_called()

    def test_other_currency_is_converted(self):
        with patch(CONVERT, return_value=48050) as convert:
            self.assertEqual(48050.0, price_quote.amount_usd(38440, "GBP"))
        convert.assert_called_once_with(38440.0, "GBP", "USD")

    def test_unconvertible_currency_is_unknown_not_the_native_amount(self):
        with patch(CONVERT, side_effect=ValueError("unsupported currency")):
            self.assertIsNone(price_quote.amount_usd(1_995_000, "KZT"))

    def test_missing_or_invalid_amount_is_unknown_not_zero(self):
        for amount in (None, "", "n/a", float("nan"), float("inf"), -1, True):
            with self.subTest(amount=amount):
                self.assertIsNone(price_quote.amount_usd(amount, "USD"))
        self.assertIsNone(price_quote.amount_usd(1000, None))
        self.assertEqual(0.0, price_quote.amount_usd(0, "USD"))


class UsdRangeTests(unittest.TestCase):
    def test_annual_quote_converts_both_bounds(self):
        with patch(CONVERT, side_effect=doubled):
            self.assertEqual((200.0, 400.0), price_quote.usd_range({"min": 100, "max": 200, "currency": "GBP"}))

    def test_non_annual_quote_is_not_comparable(self):
        quote = {"min": 14000, "max": 14000, "currency": "USD", "annual_comparable": False}
        self.assertIsNone(price_quote.usd_range(quote))
        self.assertIsNone(price_quote.published_ranges_usd({**quote, "amounts": [14000]}))

    def test_quote_without_a_comparability_flag_is_annual(self):
        # Earlier-record quotes carry no flag; reviewed quotes always state it.
        self.assertEqual((0.0, 0.0), price_quote.usd_range({"min": 0, "max": 0, "currency": "USD"}))

    def test_invalid_bounds_or_missing_currency_give_no_range(self):
        for quote in (
            {"min": 200, "max": 100, "currency": "USD"},
            {"min": None, "max": 100, "currency": "USD"},
            {"min": 100, "max": 200},
            "not a quote",
        ):
            with self.subTest(quote=quote):
                self.assertIsNone(price_quote.usd_range(quote))

    def test_one_unconvertible_bound_gives_no_range(self):
        with patch(CONVERT, side_effect=ValueError("unsupported")):
            self.assertIsNone(price_quote.usd_range({"min": 1, "max": 2, "currency": "ZZZ"}))

    def test_published_only_reads_published_intervals_and_skips_calculated_totals(self):
        quote = {
            "min": 10,
            "max": 90,
            "currency": "USD",
            "published_intervals": [{"min": 20, "max": 30}, {"min": 50, "max": 60}],
        }
        self.assertEqual((10.0, 90.0), price_quote.usd_range(quote))
        self.assertEqual((20.0, 60.0), price_quote.usd_range(quote, published_only=True))
        self.assertIsNone(price_quote.usd_range({**quote, "published_intervals": []}, published_only=True))
        calculated = {"min": 10, "max": 90, "currency": "USD", "calculation": "tuition_plus_living_range"}
        self.assertIsNone(price_quote.usd_range(calculated, published_only=True))
        self.assertEqual((10.0, 90.0), price_quote.usd_range(calculated))


class PublishedRangesUsdTests(unittest.TestCase):
    def test_intervals_and_amounts_are_converted_one_by_one(self):
        with patch(CONVERT, side_effect=doubled):
            intervals = {"currency": "GBP", "intervals": [{"min": 1, "max": 2}, {"min": 5, "max": 6}]}
            self.assertEqual([(2.0, 4.0), (10.0, 12.0)], price_quote.published_ranges_usd(intervals))
            amounts = {"currency": "GBP", "amounts": [3, 7]}
            self.assertEqual([(6.0, 6.0), (14.0, 14.0)], price_quote.published_ranges_usd(amounts))

    def test_quote_without_separate_prices_or_with_one_unconvertible_gives_none(self):
        self.assertIsNone(price_quote.published_ranges_usd({"min": 1, "max": 2, "currency": "USD"}))
        with patch(CONVERT, side_effect=ValueError("unsupported")):
            self.assertIsNone(price_quote.published_ranges_usd({"currency": "ZZZ", "amounts": [1, 2]}))


class UsdComparisonTests(unittest.TestCase):
    def test_comparison_carries_the_range_and_each_published_price(self):
        with patch(CONVERT, side_effect=doubled):
            comparison = price_quote.usd_comparison({"min": 1, "max": 3, "currency": "GBP", "amounts": [1, 3]})
        self.assertEqual({"range": [2.0, 6.0], "published": [[2.0, 2.0], [6.0, 6.0]]}, comparison)

    def test_comparison_of_a_non_annual_or_missing_quote_has_nothing_to_compare(self):
        whole_program = {"min": 14000, "max": 14000, "currency": "USD", "annual_comparable": False}
        self.assertEqual({"range": None, "published": None}, price_quote.usd_comparison(whole_program))
        self.assertIsNone(price_quote.usd_comparison(None))


class BudgetFitTests(unittest.TestCase):
    def test_no_budget_is_not_set_even_with_a_price(self):
        for budget in (None, 0, -5, float("nan")):
            with self.subTest(budget=budget):
                self.assertEqual(("not_set", None), price_quote.budget_fit((1000.0, 2000.0), budget))

    def test_unknown_price_is_unknown_not_zero(self):
        self.assertEqual(("unknown_cost", None), price_quote.budget_fit(None, 20000))

    def test_price_against_budget(self):
        self.assertEqual(("within_budget", 0.0), price_quote.budget_fit((10000.0, 20000.0), 20000))
        self.assertEqual(("uncertain_range", None), price_quote.budget_fit((10000.0, 30000.0), 20000))
        status, gap = price_quote.budget_fit((40000.0, 50000.0), 30000)
        self.assertEqual("over_budget", status)
        self.assertAlmostEqual(0.25, gap)


if __name__ == "__main__":
    unittest.main()
