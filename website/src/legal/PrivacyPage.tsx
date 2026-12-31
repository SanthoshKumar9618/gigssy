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
          encrypted. Only our admins can see it in full, to help you or handle a case, and each view is logged.
        </li>
        <li>
          <strong>Name, email (if you add a password), home city, skills, bio, profile photo</strong>: your account and
          the profile others see.
        </li>
        <li>
          <strong>ID check (selfie + ID photo)</strong>: to keep the marketplace safe. A person
          reviews them. If you use DigiLocker, our verification partner Cashfree sends us your name, date of birth and
          Aadhaar photo, and checks that your selfie is a real person and matches that photo. We keep the ID type, its
          last 4 characters, the name on it, whether you are 18 or older, a code that stops one ID being used on two
          accounts, and the decision; the photos are deleted 30 days after the decision.
        </li>
        <li>
          <strong>Location</strong>: only while you use the app, to show nearby gigs, suggest your home city and pin a gig&apos;s place.
        </li>
        <li>
          <strong>The address of a gig you post</strong>: stored encrypted. The worker you accept sees it after opening the
          contact. The app tells you on the posting form when ID-verified workers can also see it before that: then they
          can open it while the gig is open, at most 60 different addresses a day each, the worker you accept keeps seeing it
          until the gig is finished, and we keep a record of who
          opened which gig&apos;s address. People you blocked, and workers without a verified ID, cannot. Other
          signed-in workers see only the area name, a rounded distance and an approximate point on a map, up to about
          400 metres from the real place.
        </li>
        <li>
          <strong>Your gig-alert spot, if you set one</strong>: to send you alerts for gigs near it, and to show clients
          roughly how many ID-verified workers are in an area. We count you only if you opened the app in the last 7
          days. Clients see a rounded number, such as &ldquo;5+&rdquo;, for a map square at least 2 km wide, and
          nothing at all when fewer than 3 workers are in it. They never see your spot, name or profile there. Remove
          the spot in Alert settings and you are no longer counted.
        </li>
        <li>
          <strong>Gigs, applications, chat messages, ratings and reports</strong>: to run the service and handle
          disputes.
        </li>
        <li>
          <strong>When you last had the app open</strong>: so we know when to send you an alert, and to show other signed-in
          people that you are online or when you were last seen. We keep only the latest time. You can stop showing it to
          other people in the app under Settings; Gigssy&apos;s admins still see it.
        </li>
        <li>
          <strong>Payments</strong>: what you paid for and refunds. When you pay, our payment provider Cashfree gets your
          mobile number, the amount, and an order and account number that don&apos;t contain your name. You give your card
          or UPI details to Cashfree, never to Gigssy.
        </li>
        <li>
          <strong>Device push token</strong>: to send you alerts you turned on.
        </li>
      </ul>
      <p>We do not sell your data, show ads, or use tracking or analytics tools.</p>

      <h2>2. Who else sees it</h2>
      <p>
        Other users see your public profile (name, photo, badges, rating). The hired person sees your contact after the worker opens
        it. Our service providers process data only for us: Google Cloud (hosting and storage), Firebase Cloud
        Messaging (alerts), MSG91 (text messages), Cashfree (payments), GraphHopper (address search and routes: it gets the
        address text or the positions, not who you are) and MapTiler (map pictures, loaded by your phone). We share data with police or courts only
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
      <p>
        <strong>When erasing has to wait.</strong> If a report about you for harassment, fraud or safety, or a case about a gig
        with you, is still open, we erase your data after it is decided. An admin can also keep an account for up to 180 days at a
        time when it is needed for an investigation, a legal claim or a request from the police or a court. Each time needs a
        reason and is logged, and it ends by itself.
      </p>

      <h2>5. Security and storage</h2>
      <p>
        Our staff don&apos;t read your chats. The exception: when someone reports a person about a gig, an admin can read the chat
        of those two people on that gig. Every time this happens is logged.
      </p>
      <p>
        Data travels over HTTPS and is stored in India on Google Cloud. Phone numbers, emails and addresses are
        encrypted. Staff access is limited by role and every staff action is logged. Admins can make
        a file of records (names, phone numbers, emails, gigs, payments) to handle a case or run the service; each one is
        logged too.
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
