# UniSearch

UniSearch is a university catalog: applicants find, compare, and save universities and the official offerings each one publishes.

## Admissions reading

**Reviewed university**:
A university whose admissions facts come from the reviewed admissions catalog; every other university is still described by its earlier record, whose prices and programs are shown as reference only.
_Avoid_: Canonical university, catalog university

**Admissions source**:
Where one university's admissions facts come from: the reviewed catalog for a **Reviewed university**, its earlier record otherwise. Search, UniFit and costs ask the source the same questions for both.
_Avoid_: Legacy branch, catalog check

**Study option**:
One offering a university publishes for a level of study, such as a bachelor's major or a master's program.
_Avoid_: Program (in data and code), major

**Application route**:
One way of applying that a university publishes, shared by the **Study options** it covers.
_Avoid_: Route (alone), admission route, way in

**Applicant category**:
Who is applying, such as a first-year, transfer, or graduate applicant; implied by the **Application route** rather than chosen.
_Avoid_: Applicant route, route

**Funding application**:
An **Application route** for financial support after or alongside an offer; it is not a way to be admitted.
_Avoid_: Grant route

**Default shared route**:
The first-year undergraduate **Application route** shared by all of a university's majors, read when the reader has chosen neither a **Study option** nor an **Application route**.
_Avoid_: Default route, first-year route

**Entry cycle**:
The intake a reader intends to start in, such as Fall 2027.
_Avoid_: Intake year, admission year

**Admission context**:
What a reader is looking at for one university: a **Study option**, an **Application route**, a level, an **Entry cycle**, and a fee status, each of which may be unset.
_Avoid_: Selection, admission state

**Auto-filled value**:
A part of an **Admission context** filled in because there was nothing to choose, such as the only **Application route** of a **Study option** or the only published **Entry cycle**; it is never the reader's choice and is never saved.
_Avoid_: Default (for this sense), inferred value

**Route reading**:
The published facts of one **Admission context** that a reader is shown: only facts that apply to it, and only as confirmed as each answer needs (published and reviewed, or published with stated limits). Overview, the Admission tab and the comparison show the same **Route reading**.
_Avoid_: Visible facts, filtered facts

**Admission context machine**:
The rules for how an **Admission context** changes when a reader chooses a **Study option**, an **Application route** or a field, opens a **Funding application** and returns from it, or saves the choice.
_Avoid_: Selection state, admission store

**Price quote**:
One published price that applies to an **Admission context**: a range in one currency, for a billing period, fee status and **Entry cycle**, with the exclusions the university states. A **Reviewed university**'s quotes are confirmed facts; an earlier record's quotes are reference only.
_Avoid_: Cost quote, price record, cost

**Budget fit**:
Whether a **Price quote** falls within the reader's budget (within, over, a range that straddles it, or unknown), together with how far the quote can be relied on for that answer. A price that cannot be compared in a common currency, or that is not an annual price, gives an unknown fit, never a zero price.
_Avoid_: Affordability, budget status

**Requirements checklist**:
The short list a **Route reading** gives of what to prepare: published minimums with the reader's own status, one English line, one test and the documents.
_Avoid_: Needs list
