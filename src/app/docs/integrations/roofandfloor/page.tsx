import type { Metadata } from "next";
import styles from "@/app/docs/integrations/docs.module.css";
import { ROOFANDFLOOR_LABEL, ROOFANDFLOOR_PREVIOUS_URL_DAYS } from "@/lib/roofandfloor/roofandfloor";
import { RoofandFloorDocsUrl } from "./roofandfloor-docs-url";

export const metadata: Metadata = {
  title: { absolute: "RoofandFloor | AgentzPro Docs" },
  description: "The lead format RoofandFloor sends to AgentzPro: endpoint, fields, a sample request and the reply codes.",
};

const LABEL = ROOFANDFLOOR_LABEL;

/** The spec's sample RoofandFloor lead. */
const SAMPLE_BODY = `{
  "enquiry_id": "RF123456",
  "name": "Ravi Kumar",
  "mobile": "9876543210",
  "email": "ravi@example.com",
  "project": "Green Valley Phase 2",
  "city": "Chennai",
  "locality": "OMR",
  "budget": "80L-1Cr",
  "property_type": "2BHK",
  "message": "Interested in site visit",
  "submitted_at": "2026-11-30T10:15:00+05:30"
}`;

/**
 * The spec's fields: name, required or not, what it holds, and the other names the RoofandFloor reader also accepts
 * (src/lib/server/roofandfloor/roofandfloor-lead-mapper.ts, in its order).
 */
const FIELD_ROWS: ReadonlyArray<readonly [string, string, string, string]> = [
  ["enquiry_id", "Optional", "RoofandFloor's own ID for the enquiry. Send the same ID on every retry.", "lead_id, id, reference_id, inquiry_id, response_id, need_id, lead_ref, lead_reference"],
  ["name", "Optional", "The customer's name.", "lead_name, customer_name, full_name, user_name, fullname, cust_name, buyer_name, contact_name, client_name, contact_person, sender_name, or first_name + last_name"],
  ["mobile", "Required if no email", "The customer's mobile number, 10 digits (+91, 91 or a leading 0 is fine).", "phone, phone_number, mobile_number, contact_number, contact, mobile_no, phone_no, contact_no, cust_mobile, cust_phone, customer_mobile, customer_phone, user_mobile, user_phone, sender_mobile"],
  ["email", "Required if no mobile", "The customer's email address.", "email_id, customer_email, user_email, email_address, cust_email, sender_email"],
  ["project", "Optional", "The project or property the enquiry is about.", "project_name, property_name, listing_name, title, society_name, property_title, listing_title, property_id, listing_id, project_id"],
  ["city", "Optional", "The city.", "city_name"],
  ["locality", "Optional", "The locality or area.", "location, area, micro_market, sub_locality, locality_name, area_name"],
  ["budget", "Optional", "The customer's budget, as text (for example 80L-1Cr).", "price, max_budget, budget_range"],
  ["property_type", "Optional", "The type of property (for example 2BHK).", "bhk, configuration, unit_type, category"],
  ["message", "Optional", "The customer's message.", "comments, query, remarks, description, notes, remark, comment, requirement, requirements, need, details"],
  ["submitted_at", "Optional", "When the customer sent the enquiry (ISO 8601, with the time zone).", "created_at, lead_date, timestamp, date"],
];

/** The replies of the RoofandFloor webhook (src/app/api/webhooks/roofandfloor/[token]/route.ts). */
const REPLY_ROWS: ReadonlyArray<readonly [string, string, string]> = [
  ["200", "Lead saved (\"success\": true, \"accepted\": 1). A retry with the same enquiry_id, or a phone number already saved as a lead, also gets this, with \"duplicate\": true; no second lead is created.", "–"],
  ["400", "Not saved: the lead is not readable.", "\"Mobile number or email not found.\", \"The body is not a lead object.\", \"More than one lead in one request.\", \"More than 100 fields.\" or \"A field name is longer than 100 characters.\""],
  ["401", "Not saved: an API-Key header was sent and it is not this URL's key.", "\"Wrong API key.\""],
  ["404", "Not saved: invalid webhook URL or token (wrong, replaced, expired, paused or disconnected).", "\"Unknown webhook.\""],
  ["413", "Not saved: payload too large (over 64 KB).", "\"Payload too large.\""],
  ["415", "Not saved: not JSON, form data or URL parameters (for example XML).", "\"The body is not JSON, form data or URL parameters.\""],
  ["429", "Not saved: rate limit exceeded. Retry later, after the Retry-After seconds.", "\"Too many leads. Try again shortly.\""],
  ["500", "Not saved: server error. Retry.", "\"Temporary failure, retry later.\""],
];

/**
 * RoofandFloor's spec page. Public: RoofandFloor's tech team reads it without signing in. Unlike the other portals,
 * AgentzPro defines the format here and RoofandFloor sends to it. A signed-in owner also sees their own webhook URL.
 */
export default function RoofandFloorDocsPage() {
  return (
    <article className={styles.doc}>
      <span className={styles.badge}>Integrations</span>
      <h1 className={styles.title}>{LABEL}</h1>
      <p className={styles.intro}>
        {LABEL} sends your property enquiries to a secret webhook URL, in the format on this page. Give {LABEL} your
        webhook URL and the link to this page, and ask them to send a test lead. Only the company owner can set this up.
      </p>

      <section className={styles.section}>
        <h2>Set it up</h2>
        <ol className={styles.stepList}>
          <li className={styles.step}>
            <span className={styles.stepNumber}>1</span>
            <div>
              <h3>Generate your webhook URL</h3>
              <p>
                On the Integrations page, select Generate webhook URL. Requires an active {LABEL} package. This is your
                company&apos;s own secret URL: keep it private and give it only to {LABEL}, because anyone who has it
                can send leads to your CRM.
              </p>
            </div>
          </li>
          <li className={styles.step}>
            <span className={styles.stepNumber}>2</span>
            <div>
              <h3>Send it to {LABEL}</h3>
              <p>Send {LABEL} your webhook URL and the link to this page yourself. Ask them to <strong>push your leads to this URL as per this spec and send a test lead</strong>.</p>
            </div>
          </li>
          <li className={styles.step}>
            <span className={styles.stepNumber}>3</span>
            <div>
              <h3>Check that leads arrive</h3>
              <p>The Integrations page shows &quot;Waiting for first lead&quot; until the first enquiry comes in, then turns to Connected with the time of the last one received.</p>
            </div>
          </li>
        </ol>
      </section>

      <section className={styles.section} aria-labelledby="endpoint">
        <h2 id="endpoint">Endpoint and method</h2>
        <p>This section is for {LABEL}&apos;s tech team.</p>
        <ul>
          <li>URL: <RoofandFloorDocsUrl /></li>
          <li>Method: <strong>POST</strong></li>
          <li>Header: <code>Content-Type: application/json</code></li>
          <li>Optional header: <code>API-Key: &lt;token&gt;</code>. The token is the last part of the webhook URL. If it is sent, it must match, or the lead is refused (401).</li>
          <li><strong>One lead per request</strong>, up to <strong>64 KB</strong> and <strong>100 fields</strong>.</li>
          <li>Every lead needs <strong>a mobile number or an email</strong>.</li>
        </ul>
        <p>
          Also accepted: form data (normal or multipart), and GET with the fields as URL parameters. JSON is read even
          when it is sent with another content type.
        </p>
      </section>

      <section className={styles.section}>
        <h2>Fields</h2>
        <p>Capitals, spaces, underscores and hyphens in a field name don&apos;t matter: <code>property_type</code>, <code>PropertyType</code> and <code>Property Type</code> are the same.</p>
        <table className={styles.table}>
          <thead>
            <tr>
              <th scope="col">Field</th>
              <th scope="col">Required</th>
              <th scope="col">What it holds</th>
              <th scope="col">Also accepted names</th>
            </tr>
          </thead>
          <tbody>
            {FIELD_ROWS.map(([field, required, meaning, names]) => (
              <tr key={field}>
                <th scope="row"><code>{field}</code></th>
                <td>{required}</td>
                <td>{meaning}</td>
                <td>{names}</td>
              </tr>
            ))}
          </tbody>
        </table>
        <p>
          <strong>Other fields:</strong> any field not in this table is kept with the lead under its own name, so no
          data is lost. If the mobile number or email is sent under another name, it is still found from its value (a
          10-digit Indian mobile number or an email address); when it is not clear which field holds it, nothing is
          guessed.
        </p>
        <p><strong>Idempotency:</strong> Send the same <code>enquiry_id</code> on retries so duplicate leads are not created.</p>
      </section>

      <section className={styles.section}>
        <h2>Sample request</h2>
        <pre className={styles.pre}>{SAMPLE_BODY}</pre>
      </section>

      <section className={styles.section}>
        <h2>What AgentzPro replies</h2>
        <table className={styles.table}>
          <thead>
            <tr>
              <th scope="col">Code</th>
              <th scope="col">Meaning</th>
              <th scope="col">Reason sent</th>
            </tr>
          </thead>
          <tbody>
            {REPLY_ROWS.map(([code, meaning, reason]) => (
              <tr key={code}>
                <th scope="row">{code}</th>
                <td>{meaning}</td>
                <td>{reason}</td>
              </tr>
            ))}
          </tbody>
        </table>
        <p>
          <strong>A lead is saved only when the reply is 200 with <code>&quot;accepted&quot;: 1</code>.</strong> Every
          other reply has <code>&quot;success&quot;: false</code> and a <code>&quot;reason&quot;</code>. An empty request
          (a URL check) gets 200 with <code>&quot;accepted&quot;: 0</code> and <code>&quot;message&quot;: &quot;Webhook ready&quot;</code>.
        </p>
      </section>

      <section className={styles.section} aria-labelledby="regenerate-warning">
        <div className={styles.warning} role="note">
          <h2 id="regenerate-warning"><span aria-hidden="true">⚠ </span>Warning: Do not click &quot;Regenerate URL&quot; without a real reason</h2>
          <ul>
            <li>Click <strong>Regenerate URL</strong> only if your webhook URL has leaked (someone outside your company has it).</li>
            <li>When you click it, a <strong>new webhook URL and a new API key are created</strong>.</li>
            <li>Your <strong>old webhook URL and API key keep working for only {ROOFANDFLOOR_PREVIOUS_URL_DAYS} days</strong> from the time you create the new URL. <strong>After {ROOFANDFLOOR_PREVIOUS_URL_DAYS} days, the old URL will not accept any leads.</strong></li>
            <li>These {ROOFANDFLOOR_PREVIOUS_URL_DAYS} days are given to save your leads. Within these {ROOFANDFLOOR_PREVIOUS_URL_DAYS} days, <strong>send {LABEL} the new URL and the new API key.</strong></li>
            <li>If {LABEL} connects the new URL within {ROOFANDFLOOR_PREVIOUS_URL_DAYS} days, <strong>both the old URL and the new URL work until the {ROOFANDFLOOR_PREVIOUS_URL_DAYS} days end.</strong> The same lead will not be added twice to your account. You can also ask {LABEL} to remove the old URL and add the new URL.</li>
            <li>If the new URL is not connected within {ROOFANDFLOOR_PREVIOUS_URL_DAYS} days, <strong>your {LABEL} leads will be lost. AgentzPro is not responsible for these lost leads. It is fully your responsibility.</strong></li>
          </ul>
        </div>
      </section>

      <section className={styles.section} aria-labelledby="disconnect-warning">
        <div className={styles.warning} role="note">
          <h2 id="disconnect-warning"><span aria-hidden="true">⚠ </span>Disconnect {LABEL}</h2>
          <ul>
            <li>Click <strong>Disconnect</strong> on the {LABEL} card to stop receiving {LABEL} leads. <strong>It works at once, with no confirmation.</strong></li>
            <li>From then on, <strong>every lead {LABEL} sends to your webhook URL is refused and cannot be recovered</strong>. This includes your old URL during its {ROOFANDFLOOR_PREVIOUS_URL_DAYS} days after a Regenerate.</li>
            <li>The {LABEL} leads already in your CRM stay as they are, and {LABEL} stays in the Source filter on the Leads page.</li>
            <li>To receive {LABEL} leads again, click <strong>Generate new webhook URL</strong> and send the new URL to {LABEL}. <strong>The disconnected URL never works again.</strong></li>
            <li>Ask {LABEL} to remove the disconnected URL.</li>
          </ul>
        </div>
      </section>

      <section className={styles.section}>
        <h2>Duplicate enquiries</h2>
        <p>
          A retry with the same <code>enquiry_id</code> is not saved twice. A new enquiry from a phone number already
          saved as a lead is not created as a second lead either: it is added as a note on the existing one, so the same
          person&apos;s history stays on one record.
        </p>
      </section>

      <section className={styles.section}>
        <h2>If an enquiry fails to save</h2>
        <p>
          A request {LABEL} sends that could not be saved appears under Failed requests on the Integrations page, with
          a plain reason and when it happened. Contact AgentzPro support with that time. The request itself is kept
          with our support team, not shown on the page.
        </p>
      </section>
    </article>
  );
}
