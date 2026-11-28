# Cadence Course Platform

The online learning platform where learners purchase courses, track lesson progress, and manage their enrollments.

## Language

**Refund**:
A return of funds previously paid for a course to the learner's original payment method, terminating their enrollment.
_Avoid_: Reversal, chargeback, cancellation

**Refund Request**:
A formal submission made by a learner asking for a refund on an eligible purchase, pending administrative review.
_Avoid_: Pending chargeback, cancellation request, dispute

**Refund Eligibility**:
The business criteria that must all be satisfied for a purchase to qualify for a refund request: within 14 calendar days of purchase, under 2 hours of watched video, and under 50% course lessons completed.
_Avoid_: Cancellation criteria, return policy window

**Team Seat**:
A course license allocated to a member from an organization's team purchase, which cannot be refunded by the individual assignee.
_Avoid_: Coupon seat, claimed license, team coupon

### Refund Request States

**Refund Request Pending Review**:
The initial state of a refund request awaiting administrative review, during which the learner retains course access.
_Avoid_: Pending chargeback, refund request pending, refund pending, reversal pending

**Refund Request Approved**:
The terminal state where staff accepts the refund request, triggering the issuance of the refund and revoking course access.
_Avoid_: Refund approved, completed reversal, accepted refund

**Refund Request Declined**:
The terminal state where staff rejects the refund request, resulting in no refund and leaving course enrollment active.
_Avoid_: Refund declined, chargeback declined, rejected refund
