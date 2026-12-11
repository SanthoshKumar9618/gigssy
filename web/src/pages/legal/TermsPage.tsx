import { Link } from "react-router";
import { LegalMeta } from "./LegalDraftNote";

/** Public Terms of use (Google Play user-generated content rule). People accept this version
 * in the app before they post a gig or apply. */
export function TermsPage() {
  return (
    <article className="card legal" style={{ display: "grid", gap: "0.75rem", maxWidth: 820 }}>
      <h1 style={{ margin: 0 }}>Terms of use</h1>
      <LegalMeta />

      <h2>1. Who can use Gigssy</h2>
      <p>
        Gigssy connects people who need short local work done (clients) with people who do it (workers) in
        Bengaluru. You must be <strong>18 or older</strong> and use your own phone number. One person, one account.
      </p>

      <h2>2. Your account</h2>
      <p>
        Keep your password and the codes we text you to yourself. You are responsible for what is done from your
        account. You can sign out on every phone from Profile, and delete your account at any time (see{" "}
        <Link to="/delete-account">Delete your account</Link>).
      </p>

      <h2>3. What is not allowed</h2>
      <p>You must not post, send or ask for any of the following, in gigs, applications, chat, photos or ratings:</p>
      <ul>
        <li>anything illegal, or work that is illegal or unsafe;</li>
        <li>sexual content or services, nudity, or anything involving children;</li>
        <li>hate, harassment, threats, bullying or violence;</li>
        <li>fake gigs, fake identities, scams, or asking for money outside the gig&apos;s agreed pay;</li>
        <li>other people&apos;s personal data, or someone else&apos;s ID documents;</li>
        <li>spam, advertising, or links to other services.</li>
      </ul>
      <p>
        Every gig, profile and chat has a <strong>Report</strong> button, and you can <strong>block</strong> anyone.
        Our team reviews reports. We can remove content, suspend or close accounts that break these terms. In an
        emergency, call 112 first.
      </p>

      <h2>4. Gigs, pay and safety</h2>
      <p>
        Clients describe the work, time and pay honestly. Workers turn up for the gigs they accept. The client pays
        the worker directly as agreed; Gigssy is not the employer of either side. Some categories (for example home
        work and security) need a verified police check. Not turning up after being hired counts against your
        account.
      </p>

      <h2>5. Payments to Gigssy</h2>
      <p>
        Some features cost money, such as unlocking a hired worker&apos;s or client&apos;s contact details, or
        boosting a gig. The price is shown before you pay and includes GST. If the gig is cancelled or closed before
        the contact can be used, the payment is refunded automatically to the way you paid.
      </p>

      <h2>6. Your content</h2>
      <p>
        You own what you post. You let Gigssy show it inside the service to do what you asked (for example showing
        your gig to nearby workers). Ratings must be honest and about the gig.
      </p>

      <h2>7. Changes and contact</h2>
      <p>
        If these terms change, the app asks you to read and accept the new version before you post or apply again.
        Privacy is explained in the <Link to="/privacy">Privacy policy</Link>.
      </p>
    </article>
  );
}
