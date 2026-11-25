# 13 — Operations SOP

**Module Alignment:** `MOD-002`, `MOD-003`, `MOD-004`, `MOD-005`, `MOD-006`, `MOD-007`, `MOD-009`, `MOD-010`, `MOD-017`  
**Security & Escalation Policy:** [10-SECURITY-PRIVACY-COMPLIANCE.md](file:///C:/Sofof_tech_2026/operix-bd/docs/10-SECURITY-PRIVACY-COMPLIANCE.md) | [14-PRODUCTION-RUNBOOK.md](file:///C:/Sofof_tech_2026/operix-bd/docs/14-PRODUCTION-RUNBOOK.md)

## 1. Operating principles

-   Follow client-specific approved policies.
-   Do not invent product details, discounts, stock or delivery
    promises.
-   Protect customer information.
-   Escalate uncertainty instead of guessing.
-   Record work in the platform.
-   Do not mark an external action successful without confirmation.
-   Keep internal notes separate from customer-visible replies.

## 2. Client onboarding SOP

1.  Confirm signed service agreement and authorized contacts.
2.  Confirm subscription, service hours and limits.
3.  Collect business profile and escalation contacts.
4.  Obtain official channel authorization.
5.  Record product catalogue, stock process and pricing.
6.  Record delivery, COD, cancellation, return and refund policies.
7.  Configure courier provider and account authorization.
8.  Configure SOP, saved replies and SLA.
9.  Run test conversations and test orders.
10. Train assigned employees.
11. Obtain client acceptance and activate service.

## 3. Inbox SOP

1.  Work assigned queue and priority order.
2.  Read conversation history and approved knowledge.
3.  Verify identity/context before sharing order details.
4.  Reply in the customer's language where practical.
5.  Do not promise unavailable stock or unapproved discounts.
6.  Link/create order only after required details are confirmed.
7.  Escalate complaints, payment disputes, policy exceptions and
    sensitive cases.
8.  Resolve only when next action is complete or documented.

## 4. Order entry SOP

-   Confirm customer name and reachable phone.
-   Confirm product/variant/quantity.
-   Confirm current price and discount authorization.
-   Confirm full delivery address.
-   Confirm COD/prepaid method.
-   Review server-calculated total.
-   Record source conversation.
-   Follow tenant verification policy.
-   Do not edit historical order price silently.

## 5. COD verification SOP

-   Use client-approved script.
-   Confirm product, quantity, address and COD total.
-   Record each call attempt and outcome.
-   Schedule callback when appropriate.
-   Do not label a customer fraudulent based only on a risk indicator.
-   Escalate cancellation or unusual requests according to policy.

## 6. Courier SOP

-   Check order is eligible and confirmed.
-   Verify phone, address, parcel details and COD amount.
-   Check for existing shipment before booking.
-   If provider outcome is unknown, reconcile before retry.
-   Save tracking reference.
-   Monitor failed delivery and return events.
-   Reconcile COD settlement separately.

## 7. Returns/refunds SOP

-   Record reason and evidence.
-   Check client return policy.
-   Obtain required approval.
-   Arrange pickup only when authorized.
-   Record received condition.
-   Calculate eligible amount.
-   Obtain refund execution approval.
-   Record provider reference or manual proof.
-   Never claim refund completed before confirmation.

## 8. Shift handover SOP

-   List unresolved conversations and tasks.
-   Set next action and due time.
-   Note blockers and escalation owner.
-   Reassign tasks before sign-out.
-   Team lead reviews urgent/overdue items.

## 9. QA SOP

-   Use current checklist version.
-   Review source activity without editing it.
-   Record evidence for deductions.
-   Create coaching/rework task where needed.
-   Keep feedback factual and actionable.
-   Track repeated issue patterns for SOP improvement.

## 10. Escalation matrix

  -----------------------------------------------------------------------
  Issue                   First owner             Escalate to
  ----------------------- ----------------------- -----------------------
  Routine product         Ops Executive           Team Lead
  question                                        

  Stock/price uncertainty Team Lead               Client contact

  Customer complaint      Team Lead               Operations Manager

  Refund/cancellation     Client-authorized       Operations Manager
  exception               approver                

  Courier unknown booking Courier operator        Operations
  outcome                                         Manager/provider
                                                  support

  Channel token expired   Integration owner       Platform Admin

  Suspected data leak     Any employee            Platform Owner/Security
                          immediately reports     lead

  Payment discrepancy     Finance Manager         Platform Owner
  -----------------------------------------------------------------------

## 11. Staff conduct

-   Use individual accounts; never share logins.
-   Never export customer lists for personal use.
-   Never store customer data on personal devices unless formally
    approved and protected.
-   Do not bypass the platform audit trail.
-   Report suspicious messages, access or data exposure immediately.
