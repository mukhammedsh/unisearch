# ADR 0002: The backend fills in an admission context

Status: Accepted

When an **Admission context** leaves nothing to choose, such as the only way to apply to a **Study option**, the only published **Entry cycle**, or the **Default shared route** when nothing is selected, the `admissions-context` endpoint fills in that value itself. It reports the value in `auto_filled` and never overwrites a value the reader set. The frontend does not store auto-filled values in the URL or in a saved choice. We moved this rule from the frontend because the university page and the comparison had drifted into two different rules. Each fill also cost an extra request, which is slow while the free-tier API wakes up. The rule also belongs with the data it reads, which lets UniFit scoring apply it to saved choices too.

## Considered Options

- **One frontend module owning the rule**: no change to the API contract, but every fill still needs another request and scoring would not see the fills. We had this rule twice in the frontend, and the two copies had diverged.
