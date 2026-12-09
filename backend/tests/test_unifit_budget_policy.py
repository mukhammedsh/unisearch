import unittest

from app.services.ai_scoring import sort_universities_ai


FACTORS = {
    "practice_vs_science": 0.5,
    "social_vs_hardcore": 0.5,
    "budget_vs_prestige": 0.5,
    "city_vs_campus": 0.5,
}


def university(uid, cost, *, requirements=None, funding_options=None, rank=10):
    profile = {"id": "entry", "label": "Entry", "requirements": requirements or {}}
    if funding_options:
        profile["funding_options"] = funding_options
    return {
        "id": uid,
        "name": uid,
        "rank": rank,
        "factors": FACTORS,
        "finance": {"total_cost_year_usd": cost, "currency": "USD"} if cost is not None else {},
        "admission_categories": [
            {"id": "undergraduate", "label": "Undergraduate", "study_levels": ["bachelor"], "requirement_profiles": [profile]}
        ],
    }


class UniFitBudgetPolicyTests(unittest.TestCase):
    def setUp(self):
        self.profile = {
            "studyLevel": "bachelor",
            "exams": [{"id": "SAT", "score": 1300}],
        }

    def test_earlier_record_price_never_decides_budget_fit(self):
        # Reviewed price quotes decide budget fit (test_admissions_scoring_integration); an earlier record's are
        # reference only, so a known reference price neither lowers the rank nor counts as within budget.
        expensive = university("expensive", 30000, requirements={"SAT": 1200}, rank=1)
        affordable = university("affordable", 15000, requirements={"SAT": 1200}, rank=100)

        for budget in (20000, 40000):
            with self.subTest(budget=budget):
                results = sort_universities_ai([affordable, expensive], {**self.profile, "budget": budget})
                self.assertEqual(["expensive", "affordable"], [row["id"] for row in results])
                for row in results:
                    match = row["matchData"]
                    self.assertEqual("unknown_cost", match["budgetStatus"])
                    self.assertIsNone(match["affordabilityGap"])
                    self.assertIsNone(match["finalPriceUSD"])
                    self.assertEqual("unavailable", match["costMode"])
                    self.assertNotIn("costRange", match)

        unset = sort_universities_ai([expensive], self.profile)[0]["matchData"]
        self.assertEqual("not_set", unset["budgetStatus"])

    def test_possible_grant_is_not_claimed_and_unknown_cost_is_not_zero(self):
        grant = university(
            "grant",
            30000,
            requirements={"SAT": 1200},
            funding_options=[
                {"id": "award", "label": "Potential award", "funding_type": "grant", "finance_override": {"total_cost_year_usd": 0}}
            ],
        )
        unknown = university("unknown", None, requirements={"SAT": 1200})
        results = sort_universities_ai([grant, unknown], {**self.profile, "budget": 20000})
        by_id = {row["id"]: row["matchData"] for row in results}

        self.assertIsNone(by_id["grant"]["grantPotential"])
        self.assertIsNone(by_id["grant"]["finalPriceUSD"])
        self.assertIsNone(by_id["unknown"]["finalPriceUSD"])
        self.assertIsNone(by_id["unknown"]["costYearUSD"])
        self.assertEqual("unknown_cost", by_id["unknown"]["budgetStatus"])
        self.assertIsNone(by_id["unknown"]["affordabilityGap"])

    def test_missing_academic_evidence_has_no_neutral_fifty_percent(self):
        known = university("known", 15000, requirements={"SAT": 1200}, rank=100)
        unscored = university("unscored", 15000, rank=1)
        results = sort_universities_ai([unscored, known], {**self.profile, "budget": 20000})
        by_id = {row["id"]: row["matchData"] for row in results}

        self.assertIsNone(by_id["unscored"]["requirementsFitPercent"])
        self.assertIsNone(by_id["unscored"]["requirementsGap"])
        self.assertEqual(100, by_id["known"]["requirementsFitPercent"])
        self.assertEqual("known", results[0]["id"])


if __name__ == "__main__":
    unittest.main()
