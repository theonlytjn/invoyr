import { notFound } from "next/navigation";
import Link from "next/link";
import type { Metadata } from "next";
import GuideDoc from "@/components/marketing/GuideDoc";
import { HELP_GUIDES, getGuide } from "@/config/help-guides";
import { TRIAL_DAYS } from "@/config/plans";

export function generateStaticParams() {
  return HELP_GUIDES.map((guide) => ({ slug: guide.slug }));
}

export async function generateMetadata({
  params,
}: {
  params: Promise<{ slug: string }>;
}): Promise<Metadata> {
  const { slug } = await params;
  const guide = getGuide(slug);
  if (!guide) return {};

  return {
    title: `${guide.title} — Invoyr help`,
    description: guide.summary,
  };
}

/**
 * Guide bodies live here rather than in MDX: there are few enough that a map
 * keeps them typechecked and searchable, with no extra build step.
 */
const BODIES: Record<string, React.ReactNode> = {
  "getting-started": (
    <>
      <p>
        Everything on your invoices — your name, address, logo and colour — comes from your
        business settings. Five minutes here makes every invoice you ever send look right.
      </p>

      <h2>1. Create your account</h2>
      <p>
        Sign up with an email address and password, or continue with Google. You&apos;ll confirm
        your email, then set up your business: name, address, VAT number if you have one, and the
        email address your clients should reply to.
      </p>

      <h2>2. Add your logo and colour</h2>
      <p>
        Upload a logo (PNG, JPG or WebP, up to 2MB) and pick an accent colour. Both appear on
        your invoices, on the page your clients pay from, and in the emails sent on your behalf.
        You can change them later in <strong>Settings → Company</strong>.
      </p>
      <p>
        If you choose a very light colour, text that sits on it switches to dark automatically, so
        nothing disappears.
      </p>

      <h2>3. Choose a plan</h2>
      <p>
        Pick the plan that fits and add a card to start your {TRIAL_DAYS}-day trial. Nothing is
        charged until the trial ends, and you can cancel before then. See{" "}
        <Link href="/help/plans-and-billing">your trial, plan and billing</Link> for what happens
        next.
      </p>

      <h2>4. Set your invoice defaults</h2>
      <p>
        In <strong>Settings → Invoices</strong> you can set your invoice number prefix, default
        payment terms, and the notes and terms that appear at the bottom of every invoice. Setting
        these once saves retyping them on every invoice.
      </p>

      <h2>What next</h2>
      <p>
        You&apos;re ready to{" "}
        <Link href="/help/sending-your-first-invoice">send your first invoice</Link>.
      </p>
    </>
  ),

  "sending-your-first-invoice": (
    <>
      <p>
        An invoice needs a client, some line items and a due date. Everything else — numbering,
        totals, the payment link — Invoyr handles.
      </p>

      <h2>1. Add a client</h2>
      <p>
        You can add clients from the Clients page, or create one without leaving the invoice: on a
        new invoice, click <strong>+ New client</strong> next to the client field. You need a
        contact name and an email address; company name is optional. Everything else can be filled
        in later.
      </p>

      <h2>2. Build the invoice</h2>
      <ul>
        <li>
          <strong>Line items</strong> — a description, quantity, unit price and VAT rate for each.
          Totals update as you type.
        </li>
        <li>
          <strong>Payment terms</strong> — choose 7, 14 or 30 days and the due date is set for you,
          or pick a custom date.
        </li>
        <li>
          <strong>Discount</strong> — enter an amount and, optionally, a reason. The reason is shown
          to your client beside the discount, so a reduced total never looks like a mistake.
        </li>
        <li>
          <strong>PO number, notes and terms</strong> — optional, and the last two can default from
          your settings.
        </li>
      </ul>
      <p>
        A live preview shows exactly what your client will receive, in whichever of the four
        templates you&apos;ve chosen.
      </p>

      <h2>3. Attach files if you need to</h2>
      <p>
        Once an invoice is saved you can attach files to it — a signed quote, a timesheet, a
        receipt. Your client can download them from the invoice.
      </p>

      <h2>4. Send it</h2>
      <p>
        Save the invoice, then choose <strong>Send to client…</strong> from the invoice&apos;s menu.
        Before it goes, you can check who it&apos;s going to, change who&apos;s copied in, edit the
        subject and add a personal message. Invoyr emails it in your name, from your business, with
        your message at the top and a link to view and pay. You&apos;ll get a confirmation naming
        everyone it went to.
      </p>
      <p>
        The invoice&apos;s history then records what happened and when: sent, opened by your client,
        reminders, and payment.
      </p>

      <h2>Drafts vs issued</h2>
      <p>
        <strong>Save as draft</strong> keeps an invoice editable and unsent. <strong>Save
        &amp; issue</strong> finalises it ready to send. Draft invoices don&apos;t count towards
        anything and can be deleted; issued ones can be voided but not deleted, so your numbering
        stays intact.
      </p>
    </>
  ),

  "getting-paid": (
    <>
      <p>
        Every invoice you send includes a link to a payment page branded as your business. What
        appears on that page depends on which methods you&apos;ve set up.
      </p>

      <h2>Card payments (Stripe)</h2>
      <p>
        Connect your Stripe account in <strong>Settings → Payments</strong>. Your clients then pay
        by card, and the money goes <strong>directly to your Stripe account</strong> — Invoyr never
        holds it and takes no cut of your invoices. Stripe&apos;s own fees apply.
      </p>
      <p>
        When a payment succeeds the invoice is marked paid automatically, a payment is recorded, and
        both you and your client get an email.
      </p>

      <h2>PayPal</h2>
      <p>
        Available on Business and Pro. Add your PayPal email in{" "}
        <strong>Settings → Payments</strong> and a PayPal button appears alongside card payment.
        Clients can also pay by debit or credit card through PayPal without a PayPal account.
      </p>

      <h2>Turning card payments off for one invoice</h2>
      <p>
        On a big job you may not want to pay card fees. Switch off{" "}
        <strong>Accept card payments</strong> when you create the invoice, or from the invoice
        page at any time before it&apos;s paid. The payment page then hides card and PayPal and
        shows only your bank details. It&apos;s on by default.
      </p>

      <h2>Bank transfer</h2>
      <p>
        Add your account name, sort code and account number (or IBAN and BIC) and they&apos;ll be
        shown on both the invoice and the payment page, with the invoice number as the reference.
      </p>
      <p>
        Bank transfers arrive outside Invoyr, so mark those invoices paid yourself using{" "}
        <strong>Record payment</strong> on the invoice. You can record a partial payment, and the
        balance stays outstanding.
      </p>

      <h2>What your client sees</h2>
      <p>
        A single page with your logo and colour, the invoice details, the amount due, and whichever
        payment buttons apply. No account, no login, nothing to install.
      </p>
    </>
  ),

  "chasing-late-payments": (
    <>
      <p>
        Chasing payment is the worst part of freelancing. Invoyr does it for you, politely, in your
        name.
      </p>

      <h2>Reminders before the due date</h2>
      <p>
        In <strong>Settings → Email</strong> you can have Invoyr email your client 1, 3 or 7 days
        before an invoice falls due. Each reminder is sent once per invoice. Leave them all
        unselected to switch pre-due reminders off.
      </p>

      <h2>Reminders after the due date</h2>
      <p>
        The overdue schedule sends at 3, 7, 14, 21 and 30 days past the due date — pick whichever
        intervals suit. Each goes once, and stops as soon as the invoice is paid.
      </p>

      <h2>Sending a reminder yourself</h2>
      <p>
        On any unpaid invoice, choose <strong>Send reminder</strong> for an immediate nudge. It goes
        to the client and anyone copied on that client&apos;s invoices, and is recorded in the
        invoice&apos;s history.
      </p>

      <h2>Late fees</h2>
      <p>
        You can set a late fee — a fixed amount or a percentage — with a grace period, so it only
        applies once an invoice is genuinely overdue. The fee is added to the amount due and shown
        separately, so your client can see exactly what it is.
      </p>

      <h2>Knowing where you stand</h2>
      <p>
        The dashboard shows what&apos;s outstanding, what&apos;s overdue and what&apos;s been paid.
        Each invoice&apos;s history tells you when it was sent, when your client opened the email,
        and when they opened the invoice itself — useful context before you pick up the phone.
      </p>
    </>
  ),

  "clients-and-contacts": (
    <>
      <p>
        A client record holds everything that appears on their invoices, plus who should receive
        them.
      </p>

      <h2>What a client needs</h2>
      <p>
        A contact name and email are enough to invoice someone. Add a company name, billing address
        and VAT number and they&apos;ll appear on every invoice for that client.
      </p>

      <h2>Copying other people in</h2>
      <p>
        Larger clients often want invoices sent to more than one person — an accounts inbox, a
        project manager. On the client, use <strong>Also send invoices to</strong> and add up to
        five addresses, separated by commas.
      </p>
      <p>
        Those addresses are copied on every invoice, reminder and statement for that client, and are
        filled in for you when you send, so you can change them for a single invoice. If one
        is mistyped, the invoice still goes to your main contact — a bad address never blocks the
        send.
      </p>

      <h2>Statements</h2>
      <p>
        You can email a client a statement of account: everything outstanding, in one PDF. Useful at
        month end, or when someone asks what they owe in total.
      </p>

      <h2>Archiving and deleting</h2>
      <p>
        Archiving hides a client you no longer work with while keeping their history. Deleting
        removes them — and because invoices must stay accurate, Invoyr keeps a copy of their details
        on invoices already issued, so old invoices and payment pages still show who they were for.
      </p>
    </>
  ),

  "plans-and-billing": (
    <>
      <p>
        Every plan starts with a {TRIAL_DAYS}-day free trial. There&apos;s no free tier — Invoyr is
        a paid tool, and the trial is there so you can judge it properly.
      </p>

      <h2>How the trial works</h2>
      <p>
        You choose a plan and add a card when you sign up. Nothing is charged for {TRIAL_DAYS} days.
        We email you three days before the trial ends and again the day before, so the first charge
        is never a surprise. Cancel any time before it ends and you won&apos;t be charged.
      </p>
      <p>
        Your remaining days are shown in the app, next to your plan.
      </p>

      <h2>If you don&apos;t continue</h2>
      <p>
        When a trial ends without a subscription, your account pauses: you&apos;ll be taken to the
        billing page until you choose a plan. <strong>Nothing is deleted.</strong> Your invoices,
        clients and payment history stay exactly as they were, and you can still download a full
        export of your data from <strong>Settings → Account</strong>.
      </p>

      <h2>Changing plan</h2>
      <p>
        Upgrade or downgrade at any time from <strong>Settings → Billing</strong>. Plans are billed
        annually, and a change takes effect from your next renewal — you&apos;re never charged twice
        for the same period.
      </p>

      <h2>What&apos;s in each plan</h2>
      <p>
        Full details are on the <Link href="/pricing">pricing page</Link>. In short: unlimited
        invoicing and card payments on every plan; PayPal, bulk actions, statements and removing
        Invoyr branding from Business upwards; Open Banking, API access and the heavier automation
        on Pro.
      </p>
    </>
  ),

  "getting-ready-for-your-accountant": (
    <>
      <p>
        Whether you&apos;re a sole trader doing Self Assessment or a limited company with year-end
        accounts, your accountant needs the same things: what you invoiced, what you were paid, what
        you spent (with receipts), and proof it all matches your bank. Invoyr keeps all of that in one
        place, so the year end is a download, not a shoebox.
      </p>

      <h2>1. Get your receipts in</h2>
      <p>
        Go to <strong>Expenses → Scan receipts</strong> and drop in your receipts and supplier
        invoices — PDFs, or photos taken on your phone. You can add up to ten at a time, and as many
        batches as you like.
      </p>
      <p>
        Invoyr reads each one and fills in the supplier, date, total, VAT and a suggested category.
        Nothing is counted until you&apos;ve checked it: each receipt waits in <strong>To review</strong> at
        the top of the Expenses page. Open one to check it, then press <strong>Save &amp; approve</strong>,
        or use <strong>Approve all</strong> once you&apos;ve looked through the list.
      </p>
      <p>
        Prefer to type? <strong>New expense</strong> still works, and you can attach the receipt there.
        Receipts are stored privately — only you and people you invite can open them.
      </p>

      <h2>2. Pick the right category</h2>
      <p>
        The categories match the expense headings on HMRC&apos;s self-employment return, so each total
        drops straight into the right box. A few that trip people up:
      </p>
      <ul>
        <li><strong>Equipment &amp; hardware</strong> — things you keep for more than a year (a laptop, a camera). These are claimed as capital allowances rather than as a day-to-day cost.</li>
        <li><strong>Meals &amp; entertainment</strong> — client lunches and hospitality usually <em>aren&apos;t</em> tax-deductible. Meals while travelling for work go under <strong>Travel &amp; vehicle</strong>.</li>
        <li><strong>Loan interest</strong> — only the interest, not the repayments.</li>
        <li><strong>Bank &amp; card charges</strong> — including Stripe and PayPal fees.</li>
      </ul>
      <p>
        If you&apos;re VAT registered, check the <strong>VAT included</strong> figure on each expense —
        it&apos;s what you can reclaim.
      </p>

      <h2>3. Reconcile your bank</h2>
      <p>
        Go to <strong>Accounts → Reconcile bank</strong>. Download a statement from your online banking
        as a CSV file and upload it (you can upload the same statement twice without creating
        duplicates). If your bank is connected through Open Banking, transactions appear on their own.
      </p>
      <p>For each line, Invoyr suggests what it is:</p>
      <ul>
        <li><strong>Money in</strong> — the invoice it pays. <strong>Record payment &amp; match</strong> marks the invoice paid and ties the two together.</li>
        <li><strong>Money out</strong> — the expense it matches. No expense yet? Pick a category and press <strong>Create expense</strong>.</li>
        <li><strong>Not business / transfer</strong> — for moving money between your own accounts, money you&apos;ve taken out for yourself, or loans.</li>
      </ul>

      <h2>4. Check the Accounts page</h2>
      <p>
        <strong>Accounts</strong> shows your income, expenses by HMRC heading, profit, a VAT return
        estimate and a rough tax estimate for the period. A short checklist at the top tells you what
        still needs attention — receipts waiting for review, expenses without a receipt, unpaid
        invoices and unreconciled bank lines.
      </p>
      <p>
        Choose the tax year (6 April to 5 April) for Self Assessment, or your company&apos;s financial
        year using custom dates. <strong>Invoice date</strong> counts sales when you invoice them;
        <strong> Money received</strong> counts them when you&apos;re paid. Ask your accountant which
        one you use.
      </p>
      <p>
        <strong>These are estimates.</strong> They&apos;re only as good as what&apos;s recorded, use simplified
        tax rules, and must be checked by a qualified accountant before anything is filed.
      </p>

      <h2>5. Invite your accountant — free</h2>
      <p>
        In <strong>Settings → Team</strong>, invite your accountant with the <strong>Accountant</strong>
        role. It&apos;s free on every plan and doesn&apos;t use a team seat. They can see everything, tidy up
        your expenses, reconcile and download what they need — but they can&apos;t create invoices or
        send anything to your clients.
      </p>

      <h2>6. Send the year-end pack</h2>
      <p>
        On the <strong>Accounts</strong> page, choose the period and press <strong>Download year-end
        pack</strong>. You get one ZIP file with:
      </p>
      <ul>
        <li>a summary of income, expenses by HMRC heading, profit and VAT</li>
        <li>every invoice, as a spreadsheet and as PDFs</li>
        <li>payments received and credit notes</li>
        <li>every expense with its category, VAT and receipt</li>
        <li>all your receipts, renamed by date, supplier and amount</li>
      </ul>
      <p>
        Email it, or share it however your accountant prefers. If they have their own login, they can
        download it themselves.
      </p>

      <h2>Little and often</h2>
      <p>
        Ten minutes a month — scan the month&apos;s receipts, upload the bank statement, clear the
        checklist — saves a lost weekend in January.
      </p>
    </>
  ),

  "accounts-for-accountants": (
    <>
      <p>
        Invoyr is invoicing software for freelancers and small businesses. If one of your clients
        uses it, this is what it gives you, and how to get their records ready to work with in a few
        minutes rather than a few evenings.
      </p>

      <h2>Your access</h2>
      <p>
        Your client invites you from <strong>Settings → Team</strong> with the <strong>Accountant</strong>
        role. It&apos;s free on every plan and doesn&apos;t use one of their seats. If you look after several
        clients on Invoyr, you&apos;ll have one login and can switch between businesses from the menu at
        the top of the sidebar.
      </p>
      <p>With Accountant access you can:</p>
      <ul>
        <li>see every invoice, estimate, credit note, client, payment and expense</li>
        <li>add, recategorise and approve expenses, and scan receipts</li>
        <li>record payments and reconcile the bank</li>
        <li>download exports and the year-end pack</li>
        <li>close (lock) a period once it&apos;s filed</li>
      </ul>
      <p>
        You can&apos;t create, edit, send or void invoices or estimates, change clients, or email your
        client&apos;s customers. That&apos;s enforced in the database, not just hidden in the interface.
      </p>

      <h2>Expenses and receipts</h2>
      <p>
        Expense categories line up with the SA103F expense headings (cost of goods, staff costs, car,
        van and travel, rent/rates/power/insurance, repairs, phone and office, advertising and
        entertainment, loan interest, financial charges, bad debts, professional fees, other), plus
        equipment, which is flagged for capital allowances. Each expense stores the gross amount, the
        VAT within it, the supplier, how it was paid and the receipt.
      </p>
      <p>
        Receipts your client scans are read automatically and wait in <strong>To review</strong> on the
        Expenses page until someone approves them. Only approved expenses count in reports and exports,
        and the Accounts page tells you how many are still waiting.
      </p>

      <h2>Reconciliation</h2>
      <p>
        <strong>Accounts → Reconcile bank</strong> takes a statement CSV from any UK bank (one signed
        amount column, or separate paid in and paid out columns) or an Open Banking feed. Each line gets
        suggested matches: receipts to unpaid invoices (recording the payment), receipts to invoices
        already marked paid, and payments out to expenses. Unmatched payments out can be turned into an
        expense in one step; transfers, drawings and loans can be marked as not business.
      </p>

      <h2>The Accounts page</h2>
      <p>For any date range, on an invoice-date (accruals) or money-received (cash) basis:</p>
      <ul>
        <li>income net of VAT, after credit notes; late fees are included and treated as outside the scope of VAT</li>
        <li>expenses by SA103F heading and box, with net, VAT and the cost to the business (gross if the business isn&apos;t VAT registered)</li>
        <li>profit before tax adjustments</li>
        <li>a VAT return estimate (boxes 1 and 4 to 7; 2, 8 and 9 are £0)</li>
        <li>a tax estimate: income tax and Class 4 NI for a sole trader, or corporation tax with marginal relief plus the director&apos;s salary and dividend tax for a company, using the current year&apos;s rates for England, Wales and Northern Ireland</li>
      </ul>
      <p>
        Only the business&apos;s home currency is counted; anything in other currencies is listed but left out
        of the totals, and the page says so. Invoice discounts come off the gross, so net and VAT are
        scaled down in proportion.
      </p>
      <p>
        <strong>The estimates are a starting point, not a computation.</strong> They don&apos;t cover Scottish
        rates, losses, pension relief, student loans, associated companies, short accounting periods or
        the flat rate scheme. Please treat every figure as something to check.
      </p>

      <h2>The year-end pack</h2>
      <p>One ZIP for the period you choose:</p>
      <ul>
        <li><code>summary.csv</code> — income, expenses by heading, profit and the VAT estimate</li>
        <li><code>invoices.csv</code> and <code>invoice-pdfs/</code></li>
        <li><code>payments-received.csv</code> and <code>credit-notes.csv</code></li>
        <li><code>expenses.csv</code> — date, supplier, category, SA103F heading and box, net, VAT, gross and the receipt&apos;s file name</li>
        <li><code>receipts/</code> — named <code>date_supplier_amount</code></li>
        <li><code>README.txt</code> — anything missing, such as expenses without receipts or receipts still waiting for review</li>
      </ul>
      <p>
        For Xero or QuickBooks, <strong>Reports → Accounting exports</strong> produces import-ready CSVs
        for invoices, contacts and expenses. Expenses go in tax-exclusive with VAT on its own line.
      </p>

      <h2>Closing a period</h2>
      <p>
        Once a period is filed, use <strong>Close the books</strong> on the Accounts page. Nothing dated on
        or before that day can then be added, changed or deleted — expenses, invoices or invoice lines —
        by anyone, until the period is reopened. Payments can still be recorded against older invoices.
        Closing and reopening are both written to the audit log.
      </p>

      <h2>Questions or ideas</h2>
      <p>
        We&apos;re building this with accountants. If something would save you time, tell us on the{" "}
        <Link href="/roadmap">roadmap</Link> or email us from the <Link href="/contact">contact page</Link>.
      </p>
    </>
  ),
};

export default async function HelpGuidePage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const guide = getGuide(slug);
  const body = BODIES[slug];

  if (!guide || !body) notFound();

  return (
    <GuideDoc title={guide.title} summary={guide.summary} minutes={guide.minutes}>
      {body}
    </GuideDoc>
  );
}
