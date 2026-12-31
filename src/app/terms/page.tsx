import Link from "next/link";
import type { Metadata } from "next";
import { ArrowUp } from "lucide-react";
import { PublicSiteFooter, PublicSiteHeader } from "@/components/public-site-chrome";
import { LegalDocToc, LegalDocTocMobile } from "@/components/legal-doc-toc";
import landing from "../landing.module.css";
import styles from "../privacy-policy/privacy-policy.module.css";

export const metadata: Metadata = {
  title: { absolute: "Terms of Service | AgentzPro" },
  description:
    "Terms of Service for AgentzPro, operated by AI Digital Tamizha: accounts, free trial, subscriptions, cancellation and refunds, the Meta, Google Ads, 99acres, MagicBricks, Housing.com, Sulekha, NoBroker, OLX Home, RoofandFloor and webhook integrations, acceptable use, and your data.",
};

const EFFECTIVE_DATE = "October 15, 2026";
const LAST_UPDATED = "December 31, 2026";

const TOC = [
  ["agreement", "1. Agreement to these terms"],
  ["the-service", "2. The Service"],
  ["accounts", "3. Accounts and companies"],
  ["trial", "4. Free trial"],
  ["subscriptions", "5. Subscriptions and payments"],
  ["cancellation", "6. Cancellation and refunds"],
  ["meta", "7. Meta (Facebook) integration"],
  ["google-ads", "8. Google Ads integration"],
  ["housing", "9. Housing.com integration"],
  ["99acres", "10. 99acres integration"],
  ["magicbricks", "11. MagicBricks integration"],
  ["webhook", "12. Webhook integration"],
  ["sulekha", "13. Sulekha integration"],
  ["nobroker", "14. NoBroker integration"],
  ["olx-home", "15. OLX Home integration"],
  ["roofandfloor", "16. RoofandFloor integration"],
  ["ai-labels", "17. AI features"],
  ["your-data", "18. Your data and leads"],
  ["acceptable-use", "19. Acceptable use"],
  ["suspension", "20. Suspension and termination"],
  ["availability", "21. Service availability and changes"],
  ["disclaimer", "22. Disclaimer of warranties"],
  ["liability", "23. Limitation of liability"],
  ["governing-law", "24. Governing law"],
  ["changes", "25. Changes to these terms"],
  ["contact", "26. Contact us"],
] as const;

function ExternalLink({ href, children }: { href: string; children: React.ReactNode }) {
  return (
    <a className={styles.link} href={href} target="_blank" rel="noopener noreferrer">
      {children}
    </a>
  );
}

export default function TermsPage() {
  return (
    <div className={landing.page}>
      <PublicSiteHeader />
      <main id="top" className={`${styles.container} ${styles.policyWrap}`}>
        <div className={styles.policyHeader}>
          <span className={styles.policyBadge}>Terms of Service</span>
          <h1 className={styles.policyTitle}>AgentzPro Terms of Service</h1>
          <p className={styles.policyMeta}>
            <span>Effective date: {EFFECTIVE_DATE}</span>
            <span>Last updated: {LAST_UPDATED}</span>
          </p>
          <p className={styles.policyIntro}>
            These Terms of Service (&quot;Terms&quot;) are a legal agreement between you and{" "}
            <strong>AI Digital Tamizha</strong> (&quot;we&quot;, &quot;us&quot; or &quot;our&quot;), the owner and
            operator of <strong>AgentzPro</strong> (the &quot;Service&quot;), a multi-tenant, business-to-business lead
            management CRM that receives leads from Meta (Facebook and Instagram) Lead Ads, Google Ads, 99acres,
            MagicBricks, Housing.com, Sulekha, NoBroker, OLX Home, RoofandFloor and your own tools (webhook). Please read them
            carefully. By creating an account or using the Service, you agree to these Terms and to our{" "}
            <Link className={styles.link} href="/privacy-policy">Privacy Policy</Link>.
          </p>
        </div>

        <div className={styles.layout}>
          <LegalDocToc entries={TOC} />

          <article className={styles.doc}>
            <LegalDocTocMobile entries={TOC} />

            <section id="agreement" className={styles.section}>
              <span className={styles.sectionNum}>01</span>
              <h2 className={styles.sectionTitle}>Agreement to these terms</h2>
              <p>
                By signing up, logging in or otherwise using AgentzPro, you confirm that you have read and agree to
                these Terms. If you use the Service on behalf of a business, you confirm that you have the authority to
                bind that business, and &quot;you&quot; includes that business. The Service is for business use only
                and is not offered to anyone under 18 years of age. If you do not agree to these Terms, do not use the
                Service.
              </p>
            </section>

            <section id="the-service" className={styles.section}>
              <span className={styles.sectionNum}>02</span>
              <h2 className={styles.sectionTitle}>The Service</h2>
              <p>AgentzPro lets a business:</p>
              <ul>
                <li>receive leads from its own Meta Lead Ads (Facebook and Instagram) and Google Ads lead forms;</li>
                <li>receive property enquiries from its own 99acres, MagicBricks, Housing.com, NoBroker, OLX Home and RoofandFloor accounts;</li>
                <li>receive customer enquiries from its own Sulekha account;</li>
                <li>receive leads from its own tools through a webhook, such as website forms, Zapier or Pabbly;</li>
                <li>add leads by hand, such as people who call the business;</li>
                <li>see an AI score and label (Hot, Warm or Cold) on each lead from Meta, Google Ads, 99acres, MagicBricks, Housing.com, Sulekha, NoBroker, OLX Home, RoofandFloor or its webhook;</li>
                <li>organise and track leads, assign them to team members, and record statuses, notes and follow-up tasks with reminders; and</li>
                <li>view a dashboard of its leads and download it as a PDF.</li>
              </ul>
              <p>
                Each company&apos;s data is kept separate from every other company&apos;s data. Features may be added,
                changed or removed over time.
              </p>
            </section>

            <section id="accounts" className={styles.section}>
              <span className={styles.sectionNum}>03</span>
              <h2 className={styles.sectionTitle}>Accounts and companies</h2>
              <ul>
                <li>
                  <strong>One login, one company.</strong> Each login belongs to a single company. A person who already
                  has an account cannot be added to a second company with the same login.
                </li>
                <li>
                  <strong>Owner and team members.</strong> The person who creates the company is its owner. The owner
                  manages billing, connects Facebook and Google Ads, and can invite, block or re-enable team members and
                  give them roles. The owner is responsible for the actions of the people they invite.
                </li>
                <li>
                  <strong>Accurate information.</strong> You must give accurate details when you sign up and keep them
                  up to date.
                </li>
                <li>
                  <strong>Keep your login secure.</strong> You are responsible for all activity under your account. Do
                  not share your login. Tell us immediately if you believe your account has been used without
                  permission. For your protection, an inactive session may be signed out automatically.
                </li>
              </ul>
            </section>

            <section id="trial" className={styles.section}>
              <span className={styles.sectionNum}>04</span>
              <h2 className={styles.sectionTitle}>Free trial</h2>
              <p>
                A new company starts with a 14-day free trial that includes every Pro feature. No payment details are
                needed to start. When the trial ends, your data is kept safe, but access to the CRM is paused until the
                company owner subscribes to a paid plan. We may change or withdraw the free trial at any time, and the
                trial is intended once per company.
              </p>
            </section>

            <section id="subscriptions" className={styles.section}>
              <span className={styles.sectionNum}>05</span>
              <h2 className={styles.sectionTitle}>Subscriptions and payments</h2>
              <ul>
                <li>
                  <strong>Per-seat pricing.</strong> Paid plans are priced per seat, where one seat is one person in
                  your company, including the owner. Current prices are shown on our{" "}
                  <Link className={styles.link} href="/pricing">Pricing page</Link>.
                </li>
                <li><strong>Monthly or yearly.</strong> You choose to be billed monthly or yearly.</li>
                <li>
                  <strong>Automatic renewal.</strong> Subscriptions renew automatically at the end of each billing
                  period at the then-current price until you cancel. By subscribing, you authorise recurring charges to
                  your chosen payment method.
                </li>
                <li>
                  <strong>Payment processing.</strong> Payments are processed by our payment partner, Razorpay. We do
                  not store your card or bank details. Prices are in Indian Rupees (INR), and applicable taxes are added
                  as required by law.
                </li>
                <li>
                  <strong>Failed payments.</strong> If a payment fails, access to paid features may be paused until the
                  payment is made.
                </li>
                <li>
                  <strong>Price changes.</strong> We may change our prices. A change applies from your next renewal
                  after we have told you about it.
                </li>
              </ul>
            </section>

            <section id="cancellation" className={styles.section}>
              <span className={styles.sectionNum}>06</span>
              <h2 className={styles.sectionTitle}>Cancellation and refunds</h2>
              <ul>
                <li>
                  <strong>Cancel anytime.</strong> The company owner can cancel at any time by stopping the autopay in
                  their UPI app or with their bank. Cancelling stops future renewals. You keep access until the end of the period
                  you have already paid for.
                </li>
                <li>
                  <strong>No refunds.</strong> Payments already made are not refunded, for monthly or yearly plans, and
                  we do not give partial refunds for unused time or unused seats.
                </li>
                <li>
                  <strong>After cancellation.</strong> When the paid period ends, CRM access is paused. You may ask us
                  to delete your data as described in our Privacy Policy.
                </li>
              </ul>
            </section>

            <section id="meta" className={styles.section}>
              <span className={styles.sectionNum}>07</span>
              <h2 className={styles.sectionTitle}>Meta (Facebook) integration</h2>
              <ul>
                <li>
                  <strong>Your own accounts only.</strong> You may connect only Facebook Pages and ad accounts that you
                  own or are authorised to manage.
                </li>
                <li>
                  <strong>Meta&apos;s terms apply.</strong> Your use of Meta features is also governed by Meta&apos;s own
                  terms and policies, including the Meta Platform Terms. If Meta changes, limits or withdraws access,
                  parts of the Service may stop working. We are not responsible for Meta&apos;s actions or availability.
                </li>
                <li>
                  <strong>Not affiliated with Meta.</strong> AgentzPro is an independent product and is not endorsed by
                  or affiliated with Meta Platforms, Inc.
                </li>
                <li>
                  <strong>Disconnecting.</strong> You can disconnect your Facebook Pages at any time on the Integrations
                  page, and you can also remove our app from your Facebook account settings.
                </li>
              </ul>
            </section>

            <section id="google-ads" className={styles.section}>
              <span className={styles.sectionNum}>08</span>
              <h2 className={styles.sectionTitle}>Google Ads integration</h2>
              <ul>
                <li>
                  <strong>Your own accounts only.</strong> You may connect only Google Ads accounts that you own or are
                  authorised to access, and add the AgentzPro webhook only to lead forms in those accounts.
                </li>
                <li>
                  <strong>Read-only use.</strong> AgentzPro uses your Google Ads permission only to read your Google Ads
                  account names and the campaign, ad group and asset group names for your leads. It never creates,
                  changes or pauses campaigns or ads, and never changes budgets, bids or billing. You keep full control
                  of your Google Ads accounts at all times.
                </li>
                <li>
                  <strong>Google&apos;s terms apply.</strong> Your use of Google Ads is also governed by the Google Ads
                  terms and conditions between you and Google, and by Google&apos;s policies. You must follow them, and
                  the laws that apply to your ads and lead forms. If Google changes, limits or withdraws access, parts
                  of the Service may stop working. We are not responsible for Google&apos;s actions or availability.
                </li>
                <li>
                  <strong>How we handle Google data.</strong> We use, store and share Google user data only as described
                  in our <Link className={styles.link} href="/privacy-policy#google-user-data">Privacy Policy</Link>, in
                  line with the{" "}
                  <ExternalLink href="https://developers.google.com/terms/api-services-user-data-policy">
                    Google API Services User Data Policy
                  </ExternalLink>
                  , including the Limited Use requirements. We never sell or redistribute your Google Ads account
                  data. We share it only with the service providers listed in our Privacy Policy, only to run
                  AgentzPro, and we never combine it with other companies&apos; data.
                </li>
                <li>
                  <strong>Keep your webhook key private.</strong> The webhook address and key shown on the Integrations
                  page are for your company only. Do not share them. You can replace the key at any time.
                </li>
                <li>
                  <strong>Disconnecting.</strong> The company owner can disconnect Google on the Integrations page at any
                  time, which revokes our access, and can separately stop Google Ads leads, which refuses all new
                  deliveries. You can also remove our access at{" "}
                  <ExternalLink href="https://myaccount.google.com/permissions">myaccount.google.com/permissions</ExternalLink>.
                  If you ask us by email, we will disconnect your Google Ads account from AgentzPro within 3 business
                  days.
                </li>
                <li>
                  <strong>Not affiliated with Google.</strong> AgentzPro is an independent product and is not endorsed by
                  or affiliated with Google LLC. Google and Google Ads are trademarks of Google LLC.
                </li>
              </ul>
            </section>

            <section id="housing" className={styles.section}>
              <span className={styles.sectionNum}>09</span>
              <h2 className={styles.sectionTitle}>Housing.com integration</h2>
              <ul>
                <li>
                  <strong>Your own account only.</strong> You may set up the Housing.com integration only for a
                  Housing.com account that your company owns or is authorised to use.
                </li>
                <li>
                  <strong>Keep your webhook URL private.</strong> The Housing.com webhook URL shown on the Integrations
                  page is for your company only. Give it only to your Housing.com account manager.
                </li>
                <li>
                  <strong>Regenerate the URL only if it has leaked.</strong> When you regenerate it, a new webhook URL is
                  created and the old URL keeps working for only 7 days. After 7 days, the old URL will not accept any
                  leads. Within these 7 days, you must ask your Housing.com account manager to connect the new URL. If the new URL is not
                  connected within 7 days, your Housing.com leads will be lost. AgentzPro is not responsible for these lost
                  leads; it is fully your responsibility.
                </li>
                <li>
                  <strong>Housing.com&apos;s terms apply.</strong> Your use of Housing.com is governed by your own
                  agreement with Housing.com. If Housing.com changes or stops lead delivery, this part of the Service may
                  stop working. We are not responsible for Housing.com&apos;s actions or availability.
                </li>
                <li>
                  <strong>Not affiliated with Housing.com.</strong> AgentzPro is an independent product and is not
                  endorsed by or affiliated with Housing.com.
                </li>
              </ul>
            </section>

            <section id="99acres" className={styles.section}>
              <span className={styles.sectionNum}>10</span>
              <h2 className={styles.sectionTitle}>99acres integration</h2>
              <ul>
                <li>
                  <strong>Your own account only.</strong> You may set up the 99acres integration only for a
                  99acres account that your company owns or is authorised to use.
                </li>
                <li>
                  <strong>Keep your webhook URL private.</strong> The 99acres webhook URL shown on the Integrations
                  page is for your company only. Give it only to your 99acres account manager.
                </li>
                <li>
                  <strong>Regenerate the URL only if it has leaked.</strong> When you regenerate it, a new webhook URL is
                  created and the old URL keeps working for only 7 days. After 7 days, the old URL will not accept any
                  leads. Within these 7 days, you must ask your 99acres account manager to connect the new URL. If the new URL is not
                  connected within 7 days, your 99acres leads will be lost. AgentzPro is not responsible for these lost
                  leads; it is fully your responsibility.
                </li>
                <li>
                  <strong>99acres&apos;s terms apply.</strong> Your use of 99acres is governed by your own
                  agreement with 99acres. If 99acres changes or stops lead delivery, this part of the Service may
                  stop working. We are not responsible for 99acres&apos;s actions or availability.
                </li>
                <li>
                  <strong>Not affiliated with 99acres.</strong> AgentzPro is an independent product and is not
                  endorsed by or affiliated with 99acres.
                </li>
              </ul>
            </section>

            <section id="magicbricks" className={styles.section}>
              <span className={styles.sectionNum}>11</span>
              <h2 className={styles.sectionTitle}>MagicBricks integration</h2>
              <ul>
                <li>
                  <strong>Your own account only.</strong> You may set up the MagicBricks integration only for a
                  MagicBricks account that your company owns or is authorised to use.
                </li>
                <li>
                  <strong>Keep your webhook URL private.</strong> The MagicBricks webhook URL shown on the Integrations
                  page is for your company only. Give it only to your MagicBricks account manager.
                </li>
                <li>
                  <strong>Regenerate the URL only if it has leaked.</strong> When you regenerate it, a new webhook URL is
                  created and the old URL keeps working for only 7 days. After 7 days, the old URL will not accept any
                  leads. Within these 7 days, you must ask your MagicBricks account manager to connect the new URL. If the new URL is not
                  connected within 7 days, your MagicBricks leads will be lost. AgentzPro is not responsible for these lost
                  leads; it is fully your responsibility.
                </li>
                <li>
                  <strong>MagicBricks&apos;s terms apply.</strong> Your use of MagicBricks is governed by your own
                  agreement with MagicBricks. If MagicBricks changes or stops lead delivery, this part of the Service may
                  stop working. We are not responsible for MagicBricks&apos;s actions or availability.
                </li>
                <li>
                  <strong>Not affiliated with MagicBricks.</strong> AgentzPro is an independent product and is not
                  endorsed by or affiliated with MagicBricks.
                </li>
              </ul>
            </section>

            <section id="webhook" className={styles.section}>
              <span className={styles.sectionNum}>12</span>
              <h2 className={styles.sectionTitle}>Webhook integration</h2>
              <ul>
                <li>
                  <strong>Your own tools only.</strong> You may add the webhook URL only to tools your company owns or
                  is authorised to use, such as your website forms, Zapier, Pabbly or your own software. You are
                  responsible for the leads those tools send.
                </li>
                <li>
                  <strong>Keep your webhook URL private.</strong> The webhook URL shown on the Integrations page is for
                  your company only. Anyone who has it can send leads to your CRM, so never put it in your
                  website&apos;s HTML or JavaScript.
                </li>
                <li>
                  <strong>Regenerate the URL only if it has leaked.</strong> When you regenerate it, the old URL stops
                  working at once. You must paste the new URL into every tool that sends leads. Leads sent to the old
                  URL will be lost. AgentzPro is not responsible for these lost leads; it is fully your responsibility.
                </li>
              </ul>
            </section>

            <section id="sulekha" className={styles.section}>
              <span className={styles.sectionNum}>13</span>
              <h2 className={styles.sectionTitle}>Sulekha integration</h2>
              <ul>
                <li>
                  <strong>Your own account only.</strong> You may set up the Sulekha integration only for a Sulekha
                  account that your company owns or is authorised to use.
                </li>
                <li>
                  <strong>Keep your webhook URL private.</strong> The Sulekha webhook URL shown on the Integrations page
                  is for your company only. Give it only to your Sulekha account manager.
                </li>
                <li>
                  <strong>Regenerate the URL only if it has leaked.</strong> When you regenerate it, a new webhook URL is
                  created and the old URL keeps working for only 7 days. After 7 days, the old URL will not accept any
                  leads. Within these 7 days, you must ask your Sulekha account manager to connect the new URL. If the new
                  URL is not connected within 7 days, your Sulekha leads will be lost. AgentzPro is not responsible for
                  these lost leads; it is fully your responsibility.
                </li>
                <li>
                  <strong>Sulekha&apos;s terms apply.</strong> Your use of Sulekha is governed by your own agreement with
                  Sulekha. If Sulekha changes or stops lead delivery, this part of the Service may stop working. We are
                  not responsible for Sulekha&apos;s actions or availability.
                </li>
                <li>
                  <strong>Not affiliated with Sulekha.</strong> AgentzPro is an independent product and is not endorsed
                  by or affiliated with Sulekha.
                </li>
              </ul>
            </section>

            <section id="nobroker" className={styles.section}>
              <span className={styles.sectionNum}>14</span>
              <h2 className={styles.sectionTitle}>NoBroker integration</h2>
              <ul>
                <li>
                  <strong>Your own account only.</strong> You may set up the NoBroker integration only for a NoBroker
                  account that your company owns or is authorised to use.
                </li>
                <li>
                  <strong>Keep your webhook URL private.</strong> The NoBroker webhook URL shown on the Integrations page
                  is for your company only. Give it only to your NoBroker account manager.
                </li>
                <li>
                  <strong>Regenerate the URL only if it has leaked.</strong> When you regenerate it, a new webhook URL is
                  created and the old URL keeps working for only 7 days. After 7 days, the old URL will not accept any
                  leads. Within these 7 days, you must ask your NoBroker account manager to connect the new URL. If the new
                  URL is not connected within 7 days, your NoBroker leads will be lost. AgentzPro is not responsible for
                  these lost leads; it is fully your responsibility.
                </li>
                <li>
                  <strong>NoBroker&apos;s terms apply.</strong> Your use of NoBroker is governed by your own agreement with
                  NoBroker. If NoBroker changes or stops lead delivery, this part of the Service may stop working. We are
                  not responsible for NoBroker&apos;s actions or availability.
                </li>
                <li>
                  <strong>Not affiliated with NoBroker.</strong> AgentzPro is an independent product and is not endorsed
                  by or affiliated with NoBroker.
                </li>
              </ul>
            </section>

            <section id="olx-home" className={styles.section}>
              <span className={styles.sectionNum}>15</span>
              <h2 className={styles.sectionTitle}>OLX Home integration</h2>
              <ul>
                <li>
                  <strong>Your own account only.</strong> You may set up the OLX Home integration only for an OLX Home
                  account that your company owns or is authorised to use.
                </li>
                <li>
                  <strong>Keep your webhook URL private.</strong> The OLX Home webhook URL shown on the Integrations page
                  is for your company only. Give it only to your OLX Home account manager.
                </li>
                <li>
                  <strong>Regenerate the URL only if it has leaked.</strong> When you regenerate it, a new webhook URL is
                  created and the old URL keeps working for only 7 days. After 7 days, the old URL will not accept any
                  leads. Within these 7 days, you must ask your OLX Home account manager to connect the new URL. If the new
                  URL is not connected within 7 days, your OLX Home leads will be lost. AgentzPro is not responsible for
                  these lost leads; it is fully your responsibility.
                </li>
                <li>
                  <strong>OLX Home&apos;s terms apply.</strong> Your use of OLX Home is governed by your own agreement with
                  OLX Home. If OLX Home changes or stops lead delivery, this part of the Service may stop working. We are
                  not responsible for OLX Home&apos;s actions or availability.
                </li>
                <li>
                  <strong>Not affiliated with OLX Home.</strong> AgentzPro is an independent product and is not endorsed
                  by or affiliated with OLX Home.
                </li>
              </ul>
            </section>

            <section id="roofandfloor" className={styles.section}>
              <span className={styles.sectionNum}>16</span>
              <h2 className={styles.sectionTitle}>RoofandFloor integration</h2>
              <ul>
                <li>
                  <strong>Your own account only.</strong> You may set up the RoofandFloor integration only for a
                  RoofandFloor account that your company owns or is authorised to use.
                </li>
                <li>
                  <strong>Keep your webhook URL and API key private.</strong> The RoofandFloor webhook URL and API key
                  shown on the Integrations page are for your company only. Give them only to RoofandFloor.
                </li>
                <li>
                  <strong>Regenerate the URL only if it has leaked.</strong> When you regenerate it, a new webhook URL and
                  API key are created and the old ones keep working for only 7 days. After 7 days, the old URL will not
                  accept any leads. Within these 7 days, you must send RoofandFloor the new URL and API key. If the new
                  URL is not connected within 7 days, your RoofandFloor leads will be lost. AgentzPro is not responsible
                  for these lost leads; it is fully your responsibility.
                </li>
                <li>
                  <strong>RoofandFloor&apos;s terms apply.</strong> Your use of RoofandFloor is governed by your own
                  agreement with RoofandFloor. If RoofandFloor changes or stops lead delivery, this part of the Service
                  may stop working. We are not responsible for RoofandFloor&apos;s actions or availability.
                </li>
                <li>
                  <strong>Not affiliated with RoofandFloor.</strong> AgentzPro is an independent product and is not
                  endorsed by or affiliated with RoofandFloor.
                </li>
              </ul>
            </section>

            <section id="ai-labels" className={styles.section}>
              <span className={styles.sectionNum}>17</span>
              <h2 className={styles.sectionTitle}>AI features</h2>
              <p>
                AgentzPro gives each lead from Meta, Google Ads, 99acres, MagicBricks, Housing.com, Sulekha, NoBroker, OLX Home, RoofandFloor or your webhook an
                automatic AI score and label (Hot, Warm or Cold) to help you decide who to contact first. Leads your team adds by
                hand (call-in leads) are not scored. AI can also suggest a summary and next task from a call note, and fill in
                a new lead&apos;s form from a pasted message, when your team asks for it. Scores, labels and suggestions are made by an AI model and can be wrong. Check them before you save; you decide how to treat each lead.
                What is sent to the AI, and which details are removed first,
                is described in our Privacy Policy.
              </p>
            </section>

            <section id="your-data" className={styles.section}>
              <span className={styles.sectionNum}>18</span>
              <h2 className={styles.sectionTitle}>Your data and leads</h2>
              <ul>
                <li>
                  <strong>You own your data.</strong> You keep ownership of the lead data, notes and other content your
                  company puts into the Service. You give us permission to store and process it only to provide the
                  Service to you, as described in our Privacy Policy.
                </li>
                <li>
                  <strong>Your responsibility to leads.</strong> You are responsible for having a lawful basis to contact
                  the people who submit your lead forms or call you, and for following the laws that apply to your calls,
                  messages and emails to them, including consent and do-not-disturb rules.
                </li>
                <li>
                  <strong>We do not sell your data</strong>, and we never show one company&apos;s data to another
                  company.
                </li>
                <li>
                  <strong>Deletion.</strong> You can delete lead records in the CRM, and you can ask us to delete your
                  data by contacting us. Deleted data cannot be recovered.
                </li>
              </ul>
            </section>

            <section id="acceptable-use" className={styles.section}>
              <span className={styles.sectionNum}>19</span>
              <h2 className={styles.sectionTitle}>Acceptable use</h2>
              <p>You agree not to:</p>
              <ul>
                <li>use the Service for anything unlawful, fraudulent, deceptive or abusive;</li>
                <li>send spam, or harass, threaten or deceive the people whose details you store;</li>
                <li>connect Facebook Pages, Google Ads accounts or lead forms that you are not authorised to use;</li>
                <li>try to access another company&apos;s data, or probe, scan or break the security of the Service;</li>
                <li>upload malware, or interfere with or overload the Service;</li>
                <li>copy, resell or reverse engineer the Service, or use it to build a competing product; or</li>
                <li>share one login among several people to avoid paying for seats.</li>
              </ul>
            </section>

            <section id="suspension" className={styles.section}>
              <span className={styles.sectionNum}>20</span>
              <h2 className={styles.sectionTitle}>Suspension and termination</h2>
              <p>
                We may suspend or end your access if you break these Terms, if a payment is not made, if your use puts
                the Service or other customers at risk, or if we are required to by law. You may stop using the Service
                and close your account at any time by contacting us. Sections that by their nature should continue
                (including payments owed, liability and governing law) continue after termination.
              </p>
            </section>

            <section id="availability" className={styles.section}>
              <span className={styles.sectionNum}>21</span>
              <h2 className={styles.sectionTitle}>Service availability and changes</h2>
              <p>
                We work to keep the Service running, but we do not promise it will be uninterrupted or error free. It may
                be unavailable for maintenance, or because of problems with our providers, the internet, Meta or Google.
                We may update, change or discontinue features, and we will try to give reasonable notice of any major
                change.
              </p>
            </section>

            <section id="disclaimer" className={styles.section}>
              <span className={styles.sectionNum}>22</span>
              <h2 className={styles.sectionTitle}>Disclaimer of warranties</h2>
              <p>
                The Service is provided &quot;as is&quot; and &quot;as available&quot;. To the fullest extent permitted
                by law, we give no warranty, express or implied, including any warranty of fitness for a particular
                purpose. We do not guarantee that you will receive any particular number of leads, or that every lead
                from Meta or Google will be delivered, because lead delivery depends on Meta, Google and your own ads
                and settings.
              </p>
            </section>

            <section id="liability" className={styles.section}>
              <span className={styles.sectionNum}>23</span>
              <h2 className={styles.sectionTitle}>Limitation of liability</h2>
              <p>
                To the fullest extent permitted by law, AI Digital Tamizha is not liable for any indirect, incidental,
                special or consequential loss, or for lost profits, lost leads, lost sales or lost data, arising from
                your use of the Service. Our total liability to you for any claim relating to the Service is limited to
                the amount you paid us for the Service in the three (3) months before the event that gave rise to the
                claim. Nothing in these Terms limits any liability that cannot be limited under applicable law.
              </p>
            </section>

            <section id="governing-law" className={styles.section}>
              <span className={styles.sectionNum}>24</span>
              <h2 className={styles.sectionTitle}>Governing law</h2>
              <p>
                These Terms are governed by the laws of India. Any dispute arising from them or from the Service is
                subject to the exclusive jurisdiction of the courts at Chennai, Tamil Nadu, India.
              </p>
            </section>

            <section id="changes" className={styles.section}>
              <span className={styles.sectionNum}>25</span>
              <h2 className={styles.sectionTitle}>Changes to these terms</h2>
              <p>
                We may update these Terms from time to time. When we do, we change the &quot;Last updated&quot; date at
                the top of this page. If you keep using the Service after a change takes effect, you accept the updated
                Terms. If you do not agree, you should stop using the Service.
              </p>
            </section>

            <section id="contact" className={styles.section}>
              <span className={styles.sectionNum}>26</span>
              <h2 className={styles.sectionTitle}>Contact us</h2>
              <p>If you have any questions about these Terms, please contact us:</p>
              <div className={styles.contactCard}>
                <div className={styles.contactGrid}>
                  <div className={styles.contactItem}>
                    <span className={styles.contactLabel}>Business</span>
                    <span className={styles.contactValue}>AI Digital Tamizha</span>
                  </div>
                  <div className={styles.contactItem}>
                    <span className={styles.contactLabel}>Email</span>
                    <a className={`${styles.contactValue} ${styles.link}`} href="mailto:aidigitaltamizha@gmail.com">
                      aidigitaltamizha@gmail.com
                    </a>
                  </div>
                  <div className={styles.contactItem}>
                    <span className={styles.contactLabel}>Phone Number</span>
                    <a className={`${styles.contactValue} ${styles.link}`} href="tel:+919047227223">
                      +91 90472 27223
                    </a>
                  </div>
                  <div className={styles.contactItem}>
                    <span className={styles.contactLabel}>Location</span>
                    <span className={styles.contactValue}>Lakshmi Nagar, Mudichur, Chennai 600028, Tamil Nadu, India</span>
                  </div>
                </div>
              </div>
            </section>

            <a href="#top" className={styles.backToTop}>
              <ArrowUp size={16} aria-hidden="true" /> Back to top
            </a>
          </article>
        </div>
      </main>
      <PublicSiteFooter />
    </div>
  );
}
