import { useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import {
  GroupsNavIcon,
  ReceiptIcon,
  SettleIcon,
  ShareIcon,
  PieChartIcon,
  SettingsIcon,
  ProfileIcon,
  SearchIcon,
} from './icons'
import SectionStrip from './SectionStrip'
import EmptyState from './EmptyState'

// A small inline glyph dropped into a sentence right where it names a
// real on-screen control (the Stats icon, the Share icon, a bill's ⋮
// menu) — reusing the exact same icons.jsx component the real button
// renders, so this can never quietly drift out of sync with the actual
// UI the way a screenshot would the next time an icon changes.
function Glyph({ Icon }) {
  return <Icon size={14} className="guide-glyph" />
}

// A pointer into one account Settings section ("Settings → Budgets") as a
// link that opens it there (?section=, see useSettingsPlace.js) — works the
// same from /guide and from the guide inside Settings itself. Group
// Settings mentions stay plain text: the guide isn't tied to a group, so
// there's no group page for them to open.
function SettingsLink({ section, children }) {
  return (
    <strong>
      <Link to={`/settings?section=${section}`}>{children}</Link>
    </strong>
  )
}

// A small, inert mockup of an item's "Split with" avatar row (see
// "Choosing who splits each item") — real .avatar/.avatar-row markup, not
// a screenshot, so it always matches the actual control pixel-for-pixel
// and needs no upkeep of its own. Not a real control: nothing here is
// clickable.
function AvatarDemo() {
  return (
    <div className="avatar-row guide-demo" aria-hidden="true">
      <span className="avatar active">A</span>
      <span className="avatar active">S</span>
      <span className="avatar">J</span>
    </div>
  )
}

// A tiny "before/after" mockup for Settle Up's own simplification — three
// raw debts collapsing to the one payment that has the same net effect.
// Same .balance-positive/.balance-negative classes a real bill row's
// "You lent…"/"You borrowed…" line uses, so the colors already mean what
// they mean everywhere else in the app.
function SettleDemo() {
  return (
    <div className="guide-demo guide-settle-demo" aria-hidden="true">
      <p className="muted guide-demo-label">What actually happened</p>
      <p className="guide-settle-row">
        Alex <span className="balance-negative">owes Sam $10</span>
      </p>
      <p className="guide-settle-row">
        Sam <span className="balance-negative">owes Jo $10</span>
      </p>
      <p className="guide-settle-row">
        Jo <span className="balance-negative">owes Alex $10</span>
      </p>
      <p className="muted guide-demo-label">Settle up shows instead</p>
      <p className="guide-settle-row">
        <span className="balance-positive">Nobody owes anybody — it nets out to zero</span>
      </p>
    </div>
  )
}

// A non-interactive stand-in for a row's real "⋮" button, so a topic that
// says "tap ⋮" can show the actual glyph inline instead of just the
// character — same .row-menu-btn styling the real one uses.
function MenuGlyphDemo() {
  return (
    <button type="button" className="row-menu-btn guide-demo-inline" tabIndex={-1} aria-hidden="true">
      ⋮
    </button>
  )
}

// Each topic carries its own plain-text `keywords` separate from the JSX
// body it renders — searching rendered JSX at runtime would be fragile;
// this way the search has exact, deliberate control over what a query
// like "qr" or "budget" actually matches, independent of the prose
// wording.
const GROUPS = [
  {
    id: 'getting-started',
    label: 'Getting started',
    Icon: GroupsNavIcon,
    sections: [
      {
        id: 'groups',
        title: 'Groups: creating, joining, inviting',
        keywords: 'group household trip create new join invite qr code share link pagination',
        defaultOpen: true,
        body: (
          <>
            <p>
              A <strong>group</strong> is a household, trip, or any set of people who share
              expenses. To make one, tap the green <strong>+</strong> on the groups page and
              choose <strong>New group</strong>. Or join an existing one via an invite link.
            </p>
            <p>
              To bring people in, open <strong>Group settings → People</strong>.{' '}
              <strong>Share an invite link</strong> opens your phone's own share menu, or copies
              the link where there isn't one, and <strong>QR code</strong> is for someone standing
              next to you.
            </p>
          </>
        ),
      },
      {
        id: 'personal',
        title: 'Personal spending — tracking just your own',
        keywords: 'personal solo alone just me financial companion budget my own spending',
        body: (
          <p>
            The <strong>Personal</strong> tab on the groups list opens a space that's just yours —
            created automatically the first time you open it. Categories, budgets, receipt
            scanning, subscriptions, stats, and CSV export all work exactly like a normal group;
            the only thing missing is anything about other people (Invite, who paid, who shares it,
            Settle Up), since there's never anyone in it but you. It counts toward{' '}
            <strong>Your Stats</strong> automatically, right alongside your real groups.
          </p>
        ),
      },
      {
        id: 'bank-import-basics',
        title: 'Importing a bank statement',
        keywords:
          'bank statement import transactions csv excel xlsx column match header mobile personal',
        body: (
          <>
            <p>
              <strong>Group settings → Import and tidy up → Import a bank statement</strong> turns a bank or
              credit-card statement into bills, in either group or in your Personal space.
            </p>
            <ul>
              <li>
                A <strong>CSV or Excel</strong> export from your bank, if it offers one — matched
                against its own header row locally, no AI required. Excel is there specifically
                for mobile, since redacting a PDF or exporting to CSV is realistically a
                desktop-only step.
              </li>
              <li>
                A <strong>PDF</strong>, read by whichever AI service you've set up in{' '}
                <SettingsLink section="scan">Settings → Receipt scan</SettingsLink>. Strip anything sensitive beyond the transactions
                themselves first — it's sent to that provider to be read.
              </li>
            </ul>
            <p>
              No Claude or Gemini key set up at all? A collapsible section on the same screen
              holds a ready-made prompt to copy into whichever AI chat app you already use
              (ChatGPT, Claude.ai, Gemini) — attach your own redacted statement there and paste
              back the CSV it hands you.
            </p>
          </>
        ),
      },
      {
        id: 'bank-import-categorization',
        title: 'Bank import: smarter categorization',
        keywords:
          'bank statement categorization category ai claude gemini chatgpt prompt copy paste api key double check',
        body: (
          <p>
            If you have an AI service configured, both the CSV/Excel and PDF paths use it to
            suggest a category for every transaction — and, for CSV/Excel specifically, to
            double-check the automatic column match against a few sample rows (only overriding it,
            with a notice to double-check dates and amounts, when the two genuinely disagree).
            Since CSV/Excel's own column match already works standalone without AI, that
            double-check has its own on/off checkbox right on the import screen — for anyone out
            of API quota, or who'd rather not send this file's data to that provider, without
            losing CSV/Excel import altogether. The bring-your-own-chat prompt (see above) asks
            for a category guess too, using your group's own categories, so it round-trips straight
            back in the same way.
          </p>
        ),
      },
      {
        id: 'bank-import-review',
        title: 'Bank import: review, matching categories & resuming',
        keywords:
          'bank statement review match bank categories mapping resume duplicate already imported recurring subscription',
        body: (
          <>
            <p>
              If your bank's own export already tags a transaction with a category, that's trusted
              over a fresh guess — but since a bank's own category names almost never match yours
              (and might be in another language), a one-time <strong>Match bank categories</strong>{' '}
              step comes first, asking you to match each one to a category of yours. That choice is
              remembered, so the same bank's categories only ever need matching once.
            </p>
            <p>
              Review happens one transaction at a time, not a single long list. Each card has an
              editable description (tap it to clean up the bank's own wording before it becomes a
              bill title), a category suggestion, and a checkbox before it's saved — a transaction
              that looks already imported (an overlapping statement period) or already recorded
              elsewhere (a shared expense on your own statement too) defaults to unchecked either
              way, still reviewable in case that flag is wrong. A <strong>← Back</strong> button is
              always there to fix an earlier card.
            </p>
            <p>
              Every transaction becomes a real bill the moment you move past its card, not all at
              once at the end — closing the tab partway through loses nothing already confirmed.{' '}
              <strong>Group settings → Import and tidy up</strong> shows "Resume your bank statement" next time
              you're ready to finish the rest.
            </p>
            <p>
              A charge that repeats on a schedule isn't detected automatically here — set it up as
              a <strong>Subscription</strong> by hand instead if you'd like it generated going
              forward.
            </p>
          </>
        ),
      },
      {
        id: 'guests',
        title: 'Guests — people without an account',
        keywords: 'guest no account party archive restore',
        body: (
          <>
            <p>
              Not everyone splitting a bill wants to install an app and sign up. From{' '}
              <strong>Group settings → People</strong>, add anyone by name — they can be assigned
              to items, front a bill, and owe or be owed money exactly like a real account, with
              no login of their own. One person can run the whole group for a party of guests if
              needed.
            </p>
            <p>
              Tap a guest to rename them, choose their avatar, send them the link that turns them into a
              real account, or remove them. Removing only archives them: their history stays on old
              bills, and you can restore them any time.
            </p>
          </>
        ),
      },
    ],
  },
  {
    id: 'bills-splitting',
    label: 'Bills & splitting',
    Icon: ReceiptIcon,
    sections: [
      {
        id: 'adding-items',
        title: 'Adding and editing a bill',
        keywords:
          'new bill item add type manual price quantity total edit rename math expression calculate split total by item switch remove swipe pencil',
        body: (
          <>
            <p>
              Tap the green <strong>+</strong> in any group, or on the groups page and then{' '}
              <strong>New bill</strong>. Give the bill a name and choose how to split it:
            </p>
            <ul>
              <li>
                <strong>Split the total</strong> — one amount, shared equally by the people you pick.
              </li>
              <li>
                <strong>Split by item</strong> — each item has its own price and its own people. Type
                them in, or scan the receipt (see <strong>Scanning a receipt</strong> below).
              </li>
            </ul>
            <p>
              You can switch between the two at any time and what you entered stays. Nothing is
              added to the group until you tap <strong>Save bill</strong>.
            </p>
            <p>
              To change a saved bill, open it and tap the <strong>pencil</strong>. Changes are saved as
              you make them; <strong>Done</strong> closes the form. To change one item, just tap it.
              To remove it, tap <strong>Remove</strong> there or swipe it to the left.
            </p>
            <p>
              <strong>The price fields also do quick math</strong> — type <code>2,30-1,25</code>{' '}
              and it saves as <code>1,05</code>. Handy for subtracting a discount.
            </p>
          </>
        ),
      },
      {
        id: 'splitting-items',
        title: 'Choosing who shares it',
        keywords: 'split with avatar face include exclude everyone just me default new items',
        body: (
          <>
            <p>
              Everyone starts in. Tap a face to leave that person out, and again to bring them back:
            </p>
            <AvatarDemo />
            <p>
              On a bill split by item, a tap on the main page takes someone off every item. For a
              single item, tap the item and choose there: <strong>Everyone</strong> and{' '}
              <strong>Just me</strong> are one tap away, and a double tap on a face leaves only that
              person.
            </p>
            <p>
              New items start with the people who share the bill. <strong>Add another</strong> keeps
              the people and category you just picked.
            </p>
          </>
        ),
      },
      {
        id: 'pick-your-own',
        title: 'Everyone picks their own items',
        keywords: 'pick claim own items qr code scan link guest without account restaurant supermarket receipt basket who had what',
        body: (
          <>
            <p>
              Open a bill split by item and tap <strong>Let everyone pick theirs</strong>. Say who was
              there, tick what was for everyone anyway, and show the <strong>QR code</strong> or send
              the link. People in the group can also just open the bill and tap{' '}
              <strong>Pick yours</strong>.
            </p>
            <ul>
              <li>
                Tap what you had and it lands in your basket. If two people tap the same thing, they
                share it. Of six beers you can take two.
              </li>
              <li>
                Every tap is saved at once. <strong>That's all I had</strong> tells the others you're
                done, and you can still change it until everything is settled.
              </li>
              <li>
                Only one phone around? Tap somebody's face and pick for them.
              </li>
            </ul>
            <p>
              Whoever scans the code needs no account: they say who they are and pick. The link shows
              that bill and nothing else, and stops working once everything is settled, or after 7
              days. If somebody picks as a person who has an account, that person is told.
            </p>
            <p>
              What nobody picked is shared by everyone for now. The bill points it out until somebody
              says it really was <strong>For everyone</strong>, or who had it. Until then the group says
              that what's owed can still change.
            </p>
          </>
        ),
      },
      {
        id: 'everyones-part',
        title: "Everyone's part of a bill",
        keywords: 'share recap summary who owes what lent borrowed paid person items breakdown',
        body: (
          <>
            <p>
              A bill shows each person's part under their face, and who paid. Your own line under the
              total says what you <span className="balance-positive">lent</span> or{' '}
              <span className="balance-negative">borrowed</span>.
            </p>
            <p>
              Tap a face to see that person's part, item by item. Tap more than one to see what they
              come to together, and tap again to go back.
            </p>
          </>
        ),
      },
      {
        id: 'paid-by-and-date',
        title: 'Category, who paid, date and note',
        keywords: 'paid by front money date backdate postdate calendar picker details tile category note several',
        body: (
          <>
            <p>
              Four tiles hold the rest of a bill. They're there when you add it, and when you tap the
              pencil on a saved one.
            </p>
            <p>
              <strong>Paid by</strong> is you to begin with: tap whoever paid. If more than one person
              did, see <strong>Multiple payers</strong> below.
            </p>
            <p>
              <strong>Date</strong> goes back day by day, and <strong>Open calendar</strong> reaches any
              other one. It decides which week and month the bill counts in.
            </p>
          </>
        ),
      },
      {
        id: 'managing-bill-list',
        title: 'Managing your bill list',
        keywords:
          'pagination page delete select share menu lent borrowed owe balance bulk select all danger zone press hold long press',
        body: (
          <>
            <p>
              A group with a lot of bills shows 15 at a time, newest first — handy after importing
              a big batch from Splitwise.
            </p>
            <p>
              Each bill's total sits next to its name, with — in italics underneath —{' '}
              <span className="balance-negative">"You borrowed …"</span> if your share came to
              more than you fronted, <span className="balance-positive">"You lent …"</span> if you
              fronted more than your share, or "You are not involved" otherwise. This is just about
              that one bill, separate from your overall group balance further down the page. Turn
              it off everywhere from <SettingsLink section="layout">Settings → Layout</SettingsLink> if you'd rather keep the
              list plainer.
            </p>
            <p>
              A bill you're not part of shows a grey dash where its amount would be, so the ones
              that are yours stand out. To see the amount in grey instead, choose{' '}
              <strong>Grey amount</strong> under <strong>Bills you're not in</strong> in{' '}
              <SettingsLink section="layout">Settings → Layout</SettingsLink>.
            </p>
            <p>
              The <MenuGlyphDemo /> on any bill opens <strong>Select</strong>, <strong>Share</strong>,
              and <strong>Delete</strong> for that one bill — the same place you'd land tapping the
              list's own <strong>Select</strong> toggle and checking that row yourself. Press and
              hold a bill instead for a faster shortcut straight into select mode with that row
              already checked — a small buzz confirms it triggered.
            </p>
            <p>
              With bills selected, a bar above the list offers <strong>Share</strong> (one message;
              more than one bill adds a running total) and <strong>Delete selected</strong>{' '}
              (confirms the count first). Selection carries across pages. Selecting literally
              every bill and deleting them needs the group admin, same as{' '}
              <strong>Delete all bills</strong> in <strong>Group settings → Leave or delete</strong> —
              anyone can delete a smaller subset.
            </p>
          </>
        ),
      },
      {
        id: 'searching-filtering',
        title: 'Searching and filtering bills',
        keywords: 'search filter tag category amount price range slider match any all sticky',
        body: (
          <>
            <p>
              The search bar above a group's bill list matches a bill's title or note —
              case-insensitive, partial words fine. <strong>Filters</strong> next to it opens a
              panel with two more ways to narrow the list, combining with search and each other:
            </p>
            <ul>
              <li>
                <strong>Tags</strong> — one or more categories; <strong>Match any</strong> shows
                bills with at least one, <strong>Match all</strong> only bills with every one.
              </li>
              <li>
                <strong>Amount</strong> — a two-handle slider bounded by the group's own cheapest
                and priciest bill, or tap either number to type an exact amount.
              </li>
            </ul>
            <p>
              Normally, opening a bill and coming back resets the search box and filters. Turn on{' '}
              <strong>Keep my search and filters</strong> (<SettingsLink section="groups">Settings → Groups</SettingsLink>) to
              keep them exactly as you left them instead — a real page refresh still clears them
              either way.
            </p>
          </>
        ),
      },
      {
        id: 'scanning',
        title: 'Scanning a receipt',
        keywords: 'scan ocr gemini claude ollama photo camera file pdf text html take choose api key upload drag drop computer several multiple receipts skip',
        body: (
          <>
            <p>
              Tap the <strong>camera</strong> button above the green + to photograph the receipt
              and start a new bill with it. On the new bill page you can also pick a photo from
              your <strong>Gallery</strong> or a <strong>File</strong>: a PDF, or a plain-text/HTML
              export (an emailed confirmation, say).
            </p>
            <p>
              On a computer the button is an <strong>upload</strong> arrow instead. You can also drag
              the receipt from a folder and drop it on the new bill page or, on a wide window, where
              a group says <strong>No bill open</strong>, which starts a bill with it.
            </p>
            <p>
              Then choose what reads it. The photo stays on the page so you can check the items
              against it; tap it to see it full screen. It isn't kept once the bill is saved.
            </p>
            <p>
              You can add up to 10 receipts at once. Choose <strong>One bill</strong> to put all
              their items in the same list, or <strong>A bill for each</strong> to check and save
              them one by one. Tap a small picture at the top to go back to any of them, even one
              you've saved. Closing the app loses the ones you haven't saved yet.
            </p>
            <p>Three ways to read it:</p>
            <ul>
              <li>
                <strong>Free OCR</strong> — no setup, entirely on your phone. Reads a photo, and a
                PDF too — directly if it's a digital export, or by treating it like a photo of
                itself if it's actually a scan. Doesn't read a plain-text/HTML file. Best on a
                clear, well-lit photo.
              </li>
              <li>
                <strong>Google Gemini / Anthropic Claude</strong> — more accurate, reads a
                text file too, needs your own API key (<SettingsLink section="scan">Settings → Receipt scan</SettingsLink>).
              </li>
              <li>
                <strong>A local Ollama model</strong> — private, runs on your own computer, images
                only, also set up in <SettingsLink section="scan">Settings → Receipt scan</SettingsLink>.
              </li>
            </ul>
            <p>
              The one you used last is picked for you next time, on that device. Everyone in a
              group can use a different one. Scanning into a bill that already exists uses the
              method set in <SettingsLink section="scan">Settings → Receipt scan</SettingsLink>.
            </p>
            <p>
              Receipts shorten names, so an AI service suggests a readable one. Suggested names are
              underlined until you decide: open an item to keep the name or use the printed one, or
              tap <strong>Check</strong> above the items to go through them all. What you choose, and
              any name you type yourself, is used the next time your group scans the same item. After
              Free OCR, <strong>Make names readable</strong> asks the AI service you've set up,
              sending it only the item names.
            </p>
            <p>
              Scans learn from your group's earlier items: correct an item's category twice and
              later scans usually follow it. For this, an AI service is also sent the names of some
              earlier items and their categories, but no prices, no imported bank transactions, and
              not who bought them.
            </p>
          </>
        ),
      },
      {
        id: 'multiple-payers',
        title: 'Multiple payers',
        keywords: 'multiple payers split front money paid by several people more than one',
        body: (
          <>
            <p>
              If more than one person paid, tap <strong>Paid by</strong> on the bill, then{' '}
              <strong>More than one person paid</strong>. Tap everyone who did and type how much each
              put in. Whoever has no amount typed shares what's left.
            </p>
            <p>
              The amounts have to add up to <em>exactly</em> the bill's total; a line under them says
              what's missing until they do.
            </p>
            <p>
              If the total changes later, the bill says that the amounts no longer match, with{' '}
              <strong>Fix it</strong> to put them right.
            </p>
          </>
        ),
      },
      {
        id: 'categories',
        title: 'Categories: tracking how you spend, not just how much',
        keywords: 'category categories tag tagging budget groceries stats menu rename delete sort older bills import splitwise undo tear',
        body: (
          <>
            <p>
              Every group starts with a small set — Groceries, Eating out, Household, Bills &
              utilities, Transport, Health, Other. Add your own from{' '}
              <strong>Group settings → Categories</strong>. Tap one there to change its name or
              color, or to delete it.
            </p>
            <p>
              Tagging a bill's <strong>Category</strong> (next to "Paid by") covers the whole
              receipt in one tap — the common case. If one item genuinely belongs somewhere else
              (a gift picked up during a grocery run), tap the small colored dot on that item to
              override it just for that line.
            </p>
            <p>
              Bills without one, from Splitwise or from before, are sorted in{' '}
              <strong>Group settings → Import and tidy up → Sort bills into categories</strong>.
              What can be told from Splitwise or your other bills is filled in already. The other
              names come one receipt at a time: tap a category to stamp it. If only some of its
              bills belong there, tap the list with the pencil and tick them first. Nothing is
              saved until you&apos;ve checked it all on the last page.
            </p>
            <p>
              <Glyph Icon={PieChartIcon} /> Group Stats then breaks down spending by category, so
              you see not just what you spent, but on what.
            </p>
          </>
        ),
      },
    ],
  },
  {
    id: 'settling-up',
    label: 'Settling up',
    Icon: SettleIcon,
    sections: [
      {
        id: 'settling-up',
        title: 'Settling up',
        keywords: 'settle up owe balance mark paid record payment delete simplify',
        defaultOpen: true,
        body: (
          <>
            <p>
              Every group page shows a live <strong>Settle up</strong> section — who owes whom,
              already simplified to the fewest payments needed:
            </p>
            <SettleDemo />
            <p>
              When money actually changes hands, hit <strong>Mark paid</strong> on a suggested
              payment, or record one manually (handy for a partial payment, or one that doesn't
              match a suggestion). Made a mistake? Tap the payment in <strong>History</strong>, then{' '}
              <strong>Undo</strong>.
            </p>
          </>
        ),
      },
    ],
  },
  {
    id: 'sharing-importing',
    label: 'Sharing & importing your data',
    Icon: ShareIcon,
    sections: [
      {
        id: 'recaps',
        title: 'Recaps: sharing, PDF, and CSV',
        keywords: 'recap share text pdf csv export download print',
        body: (
          <>
            <p>
              <Glyph Icon={ShareIcon} /> A single bill, and a group's own page (next to Stats and
              Settings), each have a <strong>Share</strong> button with every way to get that data
              out. Your Personal space works the same way, with a total-spent + by-category recap
              instead of who owes whom.
            </p>
            <ul>
              <li>
                <strong>Share as text</strong> — plain text formatted for pasting into a chat.
              </li>
              <li>
                <strong>Download as PDF</strong> — your browser's print dialog; choose "Save as
                PDF."
              </li>
              <li>
                <strong>Export as CSV</strong> — one row per item (a bill), or per item across
                every bill (a group), with date/bill/category/payer, for a spreadsheet or backup.
              </li>
            </ul>
          </>
        ),
      },
      {
        id: 'splitwise-import',
        title: 'Importing from Splitwise',
        keywords: 'splitwise import category categories migrate csv export spreadsheet bring in history guest member name take back undo',
        body: (
          <>
            <p>
              Your Splitwise history can come along. In Splitwise, export your group as a spreadsheet. Then,
              in Spesa, open that group's <strong>Group settings → Import and tidy up</strong>, tap{' '}
              <strong>Bring in bills from Splitwise</strong> and choose the file.
            </p>
            <p>
              You get one receipt with everything in it: bills, payments, and who's who. Tap the people to
              change who a name is; anybody new joins as a guest. Categories come along too: tap{' '}
              <strong>Categories</strong> to see what each one on Splitwise is called here. Nothing is added until you tap the button
              at the bottom, and then it all goes in at once.
            </p>
            <p>
              Changed your mind? <strong>Take it all back</strong> is right there, and the import page keeps
              offering it for the last file you brought in. Anything changed on those bills since goes too.
            </p>
          </>
        ),
      },
      {
        id: 'money-bills',
        title: 'Payments written down as bills',
        keywords: 'payment bill debt loan paid back settle up transfer money not spending turn into convert real bill',
        body: (
          <>
            <p>
              Lent somebody money and wrote it down as a bill? Then it counts as spending, though nothing was
              bought. <strong>Group settings → Import and tidy up → Payments among your bills</strong> finds
              the ones with a name like "Debt" or "Loan" and turns those you choose into payments. Nobody
              owes a cent more or less.
            </p>
            <p>
              A single bill like that asks you on its own page. If the name says nothing, tap the pencil and
              then <strong>Turn it into a payment</strong>: it's there whenever one person paid and one other
              owes all of it.
            </p>
            <p>
              Changed your mind? Tap the payment in <strong>History</strong>, then{' '}
              <strong>Turn back into a bill</strong>. It comes back just as it was.
            </p>
          </>
        ),
      },
      {
        id: 'splitwise-review',
        title: 'Splitwise: bills to look at, and the balances',
        keywords: 'splitwise review multiple payers check total balance match twice duplicate currency again leave out',
        body: (
          <>
            <p>
              The file doesn't always say who paid. When several people did, or when somebody paid just for
              themselves, Spesa asks you: tap who it was, or leave that bill out. Where the numbers point to
              an answer, it's already chosen.
            </p>
            <p>
              <strong>Money, not spending</strong> lists bills with names like "Debt" or "Loan". Turn on the
              ones that were only money changing hands, and they come in as payments.
            </p>
            <p>
              <strong>Balances</strong> tells you if everybody ends up where Splitwise has them. If not, it
              shows who is off and by how much, and you can still go ahead.
            </p>
            <p>
              You can bring in a newer file of the same group: what's already here is left alone. Something
              that looks like a bill you added by hand is left out too, under <strong>Maybe here twice</strong>,
              where you can turn it on. Bills in another currency than the group's stay behind.
            </p>
          </>
        ),
      },
    ],
  },
  {
    id: 'stats',
    label: 'Stats',
    Icon: PieChartIcon,
    sections: [
      {
        id: 'stats',
        title: 'Stats',
        keywords: 'stats statistics spending week month year category person ring graph chart columns running total swipe tabs period compare story recap wrapped',
        body: (
          <>
            <p>
              A group's page shows a quick "this week / this month" total.{' '}
              <Glyph Icon={PieChartIcon} /> <strong>Group stats</strong> goes further: what the
              whole group spent, by category, by person, by month, and the biggest bills.{' '}
              <strong>Your stats</strong> does the same for your own share across every group
              you're in, plus your overall balance, including a frozen record for any group you've
              since left.
            </p>
            <p>
              The ring shows where the money went. Swipe it, or tap the dots under it, for the same
              spending day by day, then as a running total beside the period before.
            </p>
            <p>
              Tap a colour in the ring, or a category in the list, to see its amount; tap more to add
              them up. On the other two, tap a day to see what it was made of. Tap the same thing
              again, or the link above the list, to go back. The tabs have everything else.
            </p>
            <p>
              <strong>Your month</strong> tells a month in a few full-screen pages you tap through:
              your share, where it went, and the odd price that changed. Only you can see it. Open it
              from Your Stats, or from the groups page in the first days of a new month.
            </p>
            <p>
              Tap the period at the top to pick any week, month or year, or all time; the arrows
              beside it go one back or forward. Every stats page opens on your default period
              (<SettingsLink section="layout">Settings → Layout</SettingsLink>), one for all of them.
            </p>
            <p>
              Each figure is compared with the period before: ▲ is more, ▼ is less, and "new" means
              nothing was spent on it then. All time has nothing to be compared with. Groups you've
              left count too, except that one left before this app kept track of categories only has
              plain totals: it's the empty part of the ring.
            </p>
          </>
        ),
      },
      {
        id: 'thresholds',
        title: 'Budgets: personal spending limits',
        keywords: 'threshold budget limit spending cap groceries monthly weekly',
        body: (
          <>
            <p>
              Set a weekly or monthly budget per category from <SettingsLink section="budgets">Settings → Budgets</SettingsLink>{' '}
              — a personal setting, tracking your own spending across every group you're in, not
              any one group's total. Switch between the two any time; your existing amounts adjust
              automatically rather than needing to be re-entered.
            </p>
            <p>
              <strong>A category with the same name is one shared budget</strong>, even across
              different groups — "Wine" in one group and "wine" (or the same name as a default) in
              another share a single budget rather than two separate ones.
            </p>
            <p>
              Once set, they have a <strong>Budgets</strong> tab in Your stats, and in the stats of
              any group that has the category. It's always for a week or a month (whichever you've
              picked), and always your own share, not what you've fronted for the rest of the group.
              You can hide it in <SettingsLink section="layout">Settings → Layout</SettingsLink>.
            </p>
          </>
        ),
      },
    ],
  },
  {
    id: 'group-management',
    label: 'Group management',
    Icon: SettingsIcon,
    sections: [
      {
        id: 'group-settings-nav',
        title: "Group settings: what's where",
        keywords: 'group settings nav tabs general name currency members guests people invite categories subscriptions budgets data import mute danger zone',
        body: (
          <>
            <p>
              <Glyph Icon={SettingsIcon} /> The gear on a group's page opens its settings:
            </p>
            <ul>
              <li>
                <strong>Name and currency</strong>, and muting the group's notifications for
                yourself.
              </li>
              <li>
                <strong>People</strong>: the invite link, members and guests. Tap a face to see what
                you can do with it.
              </li>
              <li>
                <strong>Categories</strong>, <strong>Subscriptions</strong> and{' '}
                <strong>Group budgets</strong>.
              </li>
              <li>
                <strong>Import and tidy up</strong>: bills from Splitwise or a bank statement,
                payments among your bills, and sorting bills into categories.
              </li>
              <li>
                <strong>Leave or delete</strong>.
              </li>
            </ul>
            <p>
              Your Personal space has no People and no Group budgets: it's only ever you. How the
              page is laid out is up to you, see <em>The Settings page</em>.
            </p>
          </>
        ),
      },
      {
        id: 'admin-permissions',
        title: 'Admin & permissions',
        keywords: 'admin permission remove kick leave transfer make owner',
        body: (
          <>
            <p>
              Each group has one <strong>admin</strong> — whoever created it, marked "admin" under
              their name in <strong>People</strong> — unless handed to someone else: tap a face,
              then <strong>Make admin</strong>. Only the admin can remove another real member; if the admin leaves,
              the role passes automatically to whoever's been in the group longest.
            </p>
            <p>
              Guests and categories are different — any active member can add, rename, or remove
              either, since that's shared group data, not removing a person against their will.
            </p>
          </>
        ),
      },
      {
        id: 'danger-zone',
        title: 'Leaving or deleting a group',
        keywords: 'danger zone delete all bills delete group leave hold confirm',
        body: (
          <>
            <p>
              Everything that can't be undone is in <strong>Group settings → Leave or delete</strong>
              . Open one to read what it does, then <strong>press and hold</strong> its button until
              it's full. Let go before that and nothing happens. With a keyboard or a screen reader,
              the button asks you to confirm instead.
            </p>
            <ul>
              <li>
                <strong>Leave this group</strong>: for anyone, any time.
              </li>
              <li>
                <strong>Delete all bills</strong> (admin only): every bill and its items, and
                payments too if you tick that. Members and categories stay.
              </li>
              <li>
                <strong>Delete this group</strong> (admin only): the group itself and all that's in
                it.
              </li>
            </ul>
            <p>Your Personal space can't be left or deleted, only emptied of its bills.</p>
          </>
        ),
      },
      {
        id: 'subscriptions',
        title: 'Subscriptions: bills on a schedule',
        keywords: 'subscription recurring bill rent template schedule weekly monthly yearly repeat frequency edit pause resume delete',
        body: (
          <>
            <p>
              Set up something that repeats — rent, a subscription, a utility bill — once, from{' '}
              <strong>Group settings → Subscriptions</strong>: a fixed amount, one payer, a fixed
              split, on a weekly/monthly/yearly schedule. Each occurrence lands as an ordinary bill
              the next time anyone opens the group on or after its due date — a group gone quiet
              for a while catches up on everything it missed, in order.
            </p>
            <p>
              Tap a subscription for <strong>Edit</strong> (title, amount,
              category, payer, split — not frequency or start date, locked in once created, since
              changing them risks throwing off which occurrences already happened),{' '}
              <strong>Pause</strong>/<strong>Resume</strong>, and <strong>Delete</strong> (asks
              whether to also delete every bill it's already generated).
            </p>
          </>
        ),
      },
    ],
  },
  {
    id: 'your-account',
    label: 'Your account',
    Icon: ProfileIcon,
    sections: [
      {
        id: 'account-settings',
        title: 'The Settings page',
        keywords:
          'currency dollar euro pound symbol dark mode light theme settings username display name rename profile avatar budget threshold scan menu overview strip tiles drawer look layout sign out leave group nav quick stats lent borrowed sticky filters notifications time zone',
        body: (
          <>
            <p>
              <Glyph Icon={ProfileIcon} /> Tapping your name (top right, anywhere in the app) opens{' '}
              <strong>Settings</strong>:
            </p>
            <ul>
              <li>
                <strong>Profile</strong> — your name and avatar, the currency new groups start with,
                and your time zone.
              </li>
              <li>
                <strong>Layout</strong> — light or dark, and how groups, bills and stats look. The
                picture on top shows each change as you make it.
              </li>
              <li>
                <strong>Notifications</strong> — which ones you get, and quiet hours.
              </li>
              <li>
                <strong>Budgets</strong> — a personal weekly or monthly limit per category.
              </li>
              <li>
                <strong>Receipt scan</strong> — who reads your receipts.
              </li>
              <li>
                <strong>Groups</strong> — a way into each group's own settings, and whether a group
                keeps your search and filters.
              </li>
              <li>
                <strong>Help and updates</strong> — this guide, what's new, and about Spesa.
              </li>
            </ul>
            <p>
              The settings pages, this one and every group's, can look three ways. Choose under{' '}
              <strong>Settings pages</strong> in{' '}
              <SettingsLink section="layout">Settings → Layout</SettingsLink>:{' '}
              <strong>Overview</strong> lists everything with how it's set, <strong>Strip</strong>{' '}
              puts the names in a row on top to tap or swipe through, and <strong>Tiles</strong>{' '}
              shows small pictures that open from the bottom.
            </p>
            <p>
              <strong>Sign out</strong> is at the end of the page, or at the top right with Strip. It
              asks you to confirm first.
            </p>
          </>
        ),
      },
    ],
  },
]

function Topic({ section, forceOpen }) {
  return (
    <details className="guide-section" open={forceOpen || section.defaultOpen}>
      <summary>{section.title}</summary>
      <div className="guide-section-body">{section.body}</div>
    </details>
  )
}

// The actual "How to use" content, pulled out of what used to be Guide.jsx's
// whole page so it can be reused two ways: standalone at /guide (kept for
// any existing deep link or bookmark), and inline inside the Settings page
// for anyone browsing in from there instead — same pattern as
// BudgetsSection.jsx/ScanSettingsSection.jsx/AboutSection.jsx.
//
// Browsing (no search query) is one group's topics at a time, picked from:
// - a row of names (SectionStrip.jsx), on /guide, as in the settings.
// - a row of chips to scroll, with `compact`: inside Settings, where it's
//   already in a column of its own.
//
// Searching bypasses both entirely and flattens every group's matching
// topics into one list, force-opened — exactly what it already did
// before this grouping existed, since a search is answering "where's the
// bit about X," not "let me browse category by category."
export default function GuideSection({ compact = false }) {
  const [query, setQuery] = useState('')
  const [activeGroupId, setActiveGroupId] = useState(GROUPS[0].id)

  const normalizedQuery = query.trim().toLowerCase()
  const isSearching = normalizedQuery.length > 0

  const searchResults = useMemo(() => {
    if (!isSearching) return []
    return GROUPS.map((group) => ({
      ...group,
      sections: group.sections.filter((s) =>
        `${s.title} ${s.keywords}`.toLowerCase().includes(normalizedQuery)
      ),
    })).filter((group) => group.sections.length > 0)
  }, [normalizedQuery, isSearching])

  const activeGroup = GROUPS.find((g) => g.id === activeGroupId) || GROUPS[0]

  return (
    <>
      <div className="receipt-tape guide-search-tape">
        <input
          type="text"
          className="guide-search-input"
          placeholder="Search the guide…"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          aria-label="Search the guide"
        />
      </div>

      {isSearching ? (
        searchResults.length === 0 ? (
          <EmptyState
            icon={SearchIcon}
            title={`Nothing matches "${query.trim()}"`}
            action={
              <button type="button" className="btn-secondary" onClick={() => setQuery('')}>
                Clear search
              </button>
            }
          >
            Try a different word, or clear the search to browse everything.
          </EmptyState>
        ) : (
          searchResults.map((group) => (
            <div key={group.id} className="guide-group">
              <h2 className="guide-group-label">{group.label}</h2>
              {group.sections.map((section) => (
                <Topic key={section.id} section={section} forceOpen />
              ))}
            </div>
          ))
        )
      ) : compact ? (
        <>
          <div className="guide-group-tabs">
            {GROUPS.map((group) => (
              <button
                key={group.id}
                type="button"
                className={`guide-group-tab${group.id === activeGroup.id ? ' active' : ''}`}
                onClick={() => setActiveGroupId(group.id)}
              >
                <group.Icon size={15} />
                {group.label}
              </button>
            ))}
          </div>
          {activeGroup.sections.map((section) => (
            <Topic key={section.id} section={section} />
          ))}
        </>
      ) : (
        <>
          <SectionStrip label="Guide" sections={GROUPS} activeId={activeGroup.id} onOpen={setActiveGroupId} />
          <div key={activeGroup.id} className="guide-topics">
            {activeGroup.sections.map((section) => (
              <Topic key={section.id} section={section} />
            ))}
          </div>
        </>
      )}
    </>
  )
}
