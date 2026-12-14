# Admin Email Center

This document describes the Next.js application's outbound-email inventory and
the read-only Admin workspace at `/admin/emails`. Platform status and issue
history remain in the root governance documentation.

## Product boundary

The Email Center has three views:

1. **Overview** summarizes active email families, trigger modes, ownership, and
   the existing Resend operations counters.
2. **Template Library** groups every active outbound family by Security,
   Orders, Delivery, Subscriptions, or Human Communication. YMI-owned fixed
   templates render with realistic non-customer sample data and support desktop
   and mobile preview widths. Provider-managed and freeform messages are
   labelled without a misleading local imitation.
3. **Delivery Events** preserves the existing service-role-backed event and
   delivery-health workspace, including its filters and responsive table/card
   views.

The workspace is deliberately read-only. It has no template save, publish,
rollback, test-send, raw HTML, sender, or link-target control.

## Template authority

`src/lib/email-template-catalog.tsx` is the single application registry for the
17 outbound families.

- Security: Guest Checkout OTP, Supabase Account Signup OTP, and Supabase
  Password Recovery.
- Orders: Order Confirmation, Stripe Payment Receipt, Unpaid Checkout
  Reminder, Team · New Order, and Team · Voice Upgrade.
- Delivery: Final PDF Delivery, Book Print Approval, and Order Logistics Update
  for shipping, delivery, and tracking changes. A successful first print release
  queues one `print_released:<finalJobId>` event in the same transaction.
  The order activity view groups it with the exact book. A rejected email can
  be retried from Final Review. A send with an unknown provider outcome needs
  receipt reconciliation before any resend. The order status is independent.
  Final PDF Delivery offers Personalised and Standard previews in all three formats.
  Confirmation previews cover single-book and supported Personalised mixed orders,
  with recording state for voice books. Print approval covers physical editions.
  Each sample has a shareable URL and uses the default customer template.
  The Subject follows the sample. Send details holds the trigger, sender, ownership and event key.
  Orders containing only digital books use the single PDF delivery answer in
  the receipt. Physical and mixed orders retain the full next-steps section.
  Digital PDF Delivery includes the 72-hour download, the order link and the
  YMI Story homepage. The physical delivery defaults include the 48-hour corrections message. The offer appears only for an identified physical
  Hardcover item, never for another line in the order or an unknown edition.
  Eligible Personalised and Standard Hardcover offers describe the in-book
  recording features. The Admin preview button is inert. Live Review Voice
  Upgrade opens the signed, per-book upgrade review page where the customer
  sees the price before payment. The delivery email omits the quote.
  The private PDF link expires 72 hours after signing. The order page remains
  available for authorized re-download. In the order's Items section, each
  released book has its own PDF link alongside its title. Releasing another
  book adds a link and preserves the earlier book's download. The order identifier is plain text.
  Standard Hardcover and Hardcover + Voice explain 72-hour PDF access and order-page
  re-download in Before We Print. Standard Voice links to the recording-only materials
  page. Standard print approval names the released story by its full catalogue title.
  Final Review and the library render the same defaults used for sending.
  The Hardcover + Voice variant links to the existing protected materials page.
  Both editions ask customers to review the PDF and reply within 48 hours of the
  delivery email. This is a reminder, not a system timer. The order and materials
  pages show whichever actions are currently allowed. Dedication locks per book at
  print release; customer recording edits lock at shipment. Confirmation mail
  links to materials without quoting a deadline.
- Subscriptions: Newsletter Confirmation and Weekly Cart Reminder.
- Human Communication: Support Reply, Partnership Reply, and General Mail.

Thirteen fixed YMI template families are locally previewable. Supabase owns two
Auth templates, Stripe owns its receipt, and General Mail is authored in the
Admin composer. These four entries expose ownership and trigger facts but no
local preview.

### Admin Inbox stationery

General Mail applies the approved compact brand layout at send time for
new messages, replies, reply-all, and forwards from all shared mailboxes.
The sender's rich text and signature stay in the body; the banner, logo,
parchment, and circular seal come from the shared artwork. The seal flows
after the body. The subject, plain-text part, recipients, attachments, reply
headers, draft storage and Sent view retain their existing behavior.

Existing send attempts keep their original HTML on retry. The event records
the layout used by new attempts so a retry keeps the same format and provider
key. No schema or provider-configuration change is required. To render the
two offline samples, run `npx tsx scripts/render-admin-outbound-previews.tsx`
and open `email-previews/admin-outbound/index.html`.

The retired `GeneralInboxReplyEmail` component and
`sendGeneralInboxReplyEmail` sender do not exist in active code. General Inbox
uses the canonical rich General Mail workspace.

## Runtime and security

- The protected Admin layout remains the page authorization boundary.
- Supabase operational reads and React Email rendering stay in the Server
  Component. The client receives only serializable catalog metadata and the
  selected sample HTML.
- The selected preview is rendered inside a sandboxed iframe. It contains only
  fixed sample data and never loads a real customer record.
- Template preview does not call Resend and cannot send email.
- No database table, Storage object, Worker behavior, sender configuration, or
  production provider template is mutated by this feature.

## Shared staff addresses

General Inbox includes Amy and Justin alongside the existing five identities.
These are shared Admin mailboxes, not separate accounts or private employee
inboxes. The existing Admin authorization, compose/reply/attachments and
delivery flow apply unchanged. Addresses are normalized to lowercase.

The required sender variables are `EMAIL_FROM_AMY` and `EMAIL_FROM_JUSTIN`
(for example `Amy <amy@your-verified-domain>`). Missing variables fail closed;
there is no fallback to another mailbox. Reply-To uses the existing inbound
domain authority. Deployment requires the matching database mailbox expansion
first; changing the Web list alone does not enable inbound projection or drafts.
No per-address Resend account or new domain/MX setup is part of this change.

## Local verification

- `npm run email-center:tests` validates registry uniqueness, summary counts,
  all preview variants, read-only Admin structure, and retirement of the old
  General Inbox sender.
- `npm run emails:preview` still builds an ignored static review site, but now
  consumes the same registry and removes obsolete generated HTML before
  rendering.
- `npm run support:tests`, `npm run admin:contracts`, `npm run test:contracts`,
  TypeScript, ESLint, and the production build cover the wider boundaries.

## Delivery evidence

Delivery Events excludes historical `external_observed` rows. These capture
business triggers such as Auth requests or Checkout Session creation.
The original rows remain in the database.

- YMI mail records provider acceptance separately from delivery. Resend message
  IDs connect the send record to signed delivered, bounced, or complained events.
  A delivery event is evidence from the provider, not proof the recipient read
  the message.
- Supabase Auth SMTP events can be included through that same signed webhook.
  Set `EMAIL_FROM_SUPABASE_AUTH` to an address reserved for the project's Auth
  SMTP. Verify the address is exclusive and that actual SMTP mail reaches the
  configured webhook before setting it. Incoming evidence records the Resend
  ID and a fixed Auth subject label so OTPs in subjects are excluded.
- The existing daily email recovery job checks up to 50 recent positive Stripe
  payments from the last seven days. Only a matching successful live charge
  with a receipt number enters the list. The UI shows when the app verified
  the Stripe receipt and labels delivery unconfirmed. Checkout creation, unpaid
  orders and declined payments do not establish receipt evidence.

## Team payment notifications

The internal Orders templates use Traditional Chinese and English product and
workflow labels. Template Library uses synthetic data and an inert link. To
render both examples locally, run `npx tsx scripts/render-team-notifications.tsx <output-folder>`.
Only a live, paid Checkout session matched to the recorded payment can
generate a team message. The protected Admin order link grants no access.
Both checkout completion paths schedule after the response. Voice upgrade
settlement uses its own purchase ID before the customer confirmation.

Activation requires server-side production configuration. Set
`TEAM_ORDER_NOTIFICATION_EMAILS` to a comma-separated list of individual
mailboxes and `TEAM_ORDER_NOTIFICATION_START_AT` to an explicit UTC ISO time
with seconds and a Z suffix. Set the start to the intended cutover, including
when adding recipients to prevent catch-up to new addresses. Check the existing
Orders sender, Resend and cron authorization. Missing recipients disable the
feature. Invalid configuration fails closed. No recipient settings live in Admin.

The receipt displays paid amounts by currency, with the original product and
shipping discounts, automatic offers and order-linked promo codes or voucher
names. Labels come from the linked instruments. If the item and shipping
calculation no longer matches payment, the receipt keeps the verified paid
amount and marks the detail for checking. Upgrade messages show the affected
purchase, production snapshot, original payment and cumulative amounts.
No street, phone, personalized title, child image or private grant is sent.

Delivery Events identifies `team_new_order` and `team_voice_upgrade`. Each
recipient has a separate reservation keyed by order or upgrade and a digest of
the normalized mailbox. Only intended recipients are stored in the standard
event recipient field. Event context contains no message body or promo codes.
The authenticated daily `/api/internal/cron/team-notifications` sweep checks
the last 48 hours from activation, up to 50 payments and 50 upgrades per run.
It verifies the linked Stripe session before sending missing messages or retrying
definitive failures. A truncated or failed run returns 503. Investigate stale
pending events against provider evidence before any manual action. An unknown
send outcome is never automatically replayed.

## Unpaid order reminders

New orders at or after `UNPAID_REMINDER_START_AT` use the creation timestamp
for the 30-minute, 24-hour and six-day checkpoints. Each order and checkpoint
has a distinct event key. The callback checks the order and its payment before
sending, and moves straight to the latest due checkpoint if an earlier
checkpoint was missed. Existing orders are not backfilled. There are at most
three scheduled messages per order. The shared Abandonment Email template
selects a distinct subject, body, and checkout button label for each stage.
The Email Center previews all three variants. The greeting uses the first
name saved on the order when available; the letter uses a child's name only
if every book has the same name. The stage remains part of the delivery
record and deduplication key.

Order Start persists the first task after saving the order items, before the
response. It publishes to QStash after the response. Each callback only looks
up the referenced task and order and creates the next task if needed. The
existing daily cron does not send from the legacy schedule table. It keeps
discount cleanup and republishes at most 25 incomplete tasks from the outbox
recovery index. The pre-existing guest claim RPC may still write legacy rows;
these have no sender. Registration failure is logged without blocking checkout.

The runtime uses the US-East-1 QStash endpoint. Configure that region's
`QSTASH_TOKEN`, `QSTASH_CURRENT_SIGNING_KEY`, and `QSTASH_NEXT_SIGNING_KEY`
as server secrets. `UNPAID_REMINDER_CALLBACK_URL` is the full canonical HTTPS
URL of `/api/internal/reminders/unpaid`; avoid a redirect at this URL.
The callback requires a signed request from QStash; it has no browser or cron
secret bypass. The provider payload contains only the order ID and stage.
The checkout link uses the same site as the configured callback.

For a new environment, apply the reviewed Database migration before enabling
the cutoff. Verify the signed callback and payment guard with a synthetic order
and test sender, and check provider and sender configuration without exposing
secrets. Missing settings disable this path and leave legacy sending off.

Use `node --test tests/unpaid-reminders-runtime.test.mjs` for the offline
timing, payment, idempotent task and real SDK verification fixtures.

## Weekly shopping cart reminders

Guest Preview uses a separate optional contact saved by the current anonymous session. Save replaces the prior address, performs no send, and never establishes account or order ownership. Fresh checkout may suggest it in an empty email field. PDF delivery continues to use the confirmed order contact. Apply the guest contact migration before deploying this dispatcher.

The same weekly job merges member and guest candidates within one budget. Each guest send rechecks contact, cart and creation ownership, sellability, opt-outs and provider suppressions. All sources share one idempotency key per normalised address and Hong Kong reminder week. Guest events have no customer ID. The dispatcher also checks deliveries reserved by the previous member-only build during that week. The reminder opens the ordinary cart for the current browser. Unsubscribe stops weekly cart reminders to that address across memberships and guest sessions and supports the existing short-lived undo flow.

The Web job runs on Vercel Cron at nominal Wednesday 11:00 Hong Kong time
(`0 3 * * 3` UTC). It is separate from QStash and the unpaid-order flow.
The default-send mode starts with an indexed page of cart owners and rechecks
each recipient: a member with a verified Auth email matching the customer
email, no delivery suppression or cart opt-out, and at least one sellable book
still in the cart and unattached to an order or payment. An account email or
Newsletter subscription alone does not qualify.

Supabase records a default grant only as needed to prepare a send, without an
affirmative consent timestamp. There is no backfill. The site footer links to
**Email Preferences**, where signed-in members can turn the reminder off or
explicitly opt in. Turning it off saves a durable opt-out even before the
first send; neither signing in nor adding to the cart resets that choice.
Cookie Settings and Newsletter do not manage this preference.

The cron requires Production, `CART_REMINDER_ENABLED=true`, and a server-only
`CART_REMINDER_UNSUBSCRIBE_SECRET` (at least 32 characters).
`CART_REMINDER_DEFAULT_ON=true` selects the cart-first mode. Setting it to
`false` or removing it and redeploying restores explicit opt-in eligibility
without deleting existing choices. To pause all weekly sends, turn off
`CART_REMINDER_ENABLED` and redeploy; keep the signing secret so existing links
still work. The deployment and first-run status are in the platform ledger.

The batch examines at most three pages of 25 customers (one extra candidate
per page is used to detect more results). It attempts at most 25 sends within
a soft 35-second budget. A capped or failed run is surfaced for operator
attention; there is no same-week catch-up job. The Support sender uses the
shared brand layout and Resend pipeline, with a mailbox/week idempotency key.
The message links to Cart and contains no book or child details.

The signed footer link opens a read-only confirmation page. Submitting the form
opts out without sign-in and offers a one-use undo valid for 10 minutes.
RFC 8058 one-click requests POST to the same endpoint, with no login, redirect,
or undo receipt. Old grants cannot change a re-enabled preference. Do not log
link tokens. Delivered test mail and the production POST established DKIM
coverage for both List-Unsubscribe headers and the opt-out readback. Gmail did
not show its own button in the test mailbox; the client controls that display.
For a scheduled run, check sent, skipped, failed and capped counts, then
reconcile send and delivery evidence in Delivery Events.

## Checking customer replies in Final Review

On a physical book, **Check replies** opens Delivery correspondence for the recipient recorded on the current revision's confirmed PDF Delivery event. Threads are grouped by whether that address wrote after the PDF email was sent. A new subject can appear alongside a direct reply. Staff read the messages to decide which book needs a correction. Reading or replying has no effect on the review clock or release status. Replies use the General Inbox's normal send path and appear in its existing thread.

Orders shows how many books need a reply check and identifies them in the book list. Its Email Activity remains scoped to the order.

## Per-book proof revisions

Final Review opens the full PDF delivery or print approval email for editing before release. The recipient, subject and book action destinations come from the server. The editor changes only this send. An unchanged message keeps the branded catalog layout when its fingerprint matches. Order Email Activity shows the confirmed body and provider evidence. A confirmed failure retries the saved wording for the same proof. Check provider evidence for an uncertain result. Cancelling a correction draft restores the published PDF without a notification and retains the original review clock.

The Final Review queue prompts staff to check replies 54 hours after the current proof's confirmed send. The customer email asks for corrections within 48 hours. Corrections suspend the queue reminder, preserve the previous customer PDF and reader, and require another release for the revised copy. The Book Approved email remains tied to actual print release, once for the book.
