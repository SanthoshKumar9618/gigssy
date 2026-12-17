import { Link } from "react-router";
import { LegalMeta } from "./LegalDraftNote";

/** Public Privacy policy (Google Play User Data policy + India's DPDP Act). Written from what
 * the code does; the store's Data safety answers (app/store/STORE_LISTING.md) must match it. */
export function PrivacyPage() {
  return (
    <article className="card legal" style={{ display: "grid", gap: "0.75rem", maxWidth: 820 }}>
      <h1 style={{ margin: 0 }}>Privacy policy</h1>
      <LegalMeta />

      <h2>1. What we collect and why</h2>
      <ul>
        <li>
          <strong>Phone number</strong>: to sign you in with a texted code and to stop fake accounts. Stored
          encrypted; staff never see it in full.
        </li>
        <li>
          <strong>Name, email (if you add a password), home city, skills, bio, profile photo</strong>: your account and
          the profile others see.
        </li>
        <li>
          <strong>ID check (selfie + ID photo) and police certificate</strong>: to keep the marketplace safe. A person
          reviews them. We keep only the ID type, its last 4 characters and the decision; the photos are deleted 30
          days after the decision.
        </li>
        <li>
          <strong>Location</strong>: only while you use the app, to show nearby gigs, suggest your home city and pin a gig&apos;s place. The
          exact address of a gig is shown only to the hired worker after an unlock.
        </li>
        <li>
          <strong>Gigs, applications, chat messages, ratings and reports</strong>: to run the service and handle
          disputes.
        </li>
        <li>
          <strong>Payments</strong>: what you paid for and refunds. Card and UPI details go to our payment provider,
          never to Gigssy.
        </li>
        <li>
          <strong>Device push token</strong>: to send you alerts you turned on.
        </li>
      </ul>
      <p>We do not sell your data, show ads, or use tracking or analytics tools.</p>

      <h2>2. Who else sees it</h2>
      <p>
        Other users see your public profile (name, photo, badges, rating). The hired person sees your contact after an
        unlock. Our service providers process data only for us: Google Cloud (hosting and storage), Firebase Cloud
        Messaging (alerts), MSG91 (text messages) and Razorpay (payments). We share data with police or courts only
        when the law requires it.
      </p>

      <h2>3. Your choices and rights</h2>
      <ul>
        <li>Change or withdraw optional consents (ID processing, location, marketing) in Profile &gt; Privacy.</li>
        <li>Download all your data as a file from Profile &gt; Privacy.</li>
        <li>Turn alerts on or off in the app&apos;s settings.</li>
        <li>
          Delete your account in Profile &gt; Privacy, or without the app on{" "}
          <Link to="/delete-account">Delete your account</Link>.
        </li>
      </ul>

      <h2>4. What happens when you delete your account</h2>
      <p>
        You have 7 days to change your mind (sign in and keep the account). After that we erase your name, phone
        number, email, password, photos, bio, skills, devices and your gig addresses. Open gigs are cancelled and open
        applications withdrawn, and anyone who paid for them is refunded.
      </p>
      <p>
        We keep, <strong>without your name or phone</strong>: the records of gigs and applications (so the other
        person&apos;s history stays correct and our team can handle disputes and fraud), payment and tax records (the
        law requires them), ratings, and our staff audit log. Chat that is part of an open report is kept until the
        report is closed.
      </p>

      <h2>5. Security and storage</h2>
      <p>
        Data travels over HTTPS and is stored in India on Google Cloud. Phone numbers, emails and addresses are
        encrypted. Staff access is limited by role and every staff action is logged.
      </p>

      <h2>6. Children</h2>
      <p>Gigssy is only for people aged 18 or older. We do not knowingly collect data from children.</p>

      <h2>7. Contact and changes</h2>
      <p>
        For privacy questions or complaints, write to our Grievance Officer at privacy@gigssy.com. If this policy
        changes, the app asks you to accept the new version.
      </p>
    </article>
  );
}
