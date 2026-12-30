import { Link } from "react-router";

/** Public safety page. The facts about ID photos and deletion must match PrivacyPage. */
export function SafetyPrivacyPage() {
  return (
    <div className="ps-wrap ps-page">
      <h1>Safety</h1>
      <p className="ps-lead">
        Know who you are dealing with, before you share your number. In danger right now? Call{" "}
        <a href="tel:112">112</a>.
      </p>

      <section aria-labelledby="id-check">
        <h2 id="id-check">ID check</h2>
        <p>Everyone passes an ID check before they post a gig or apply. You take a selfie and show an ID. A person on our team decides.</p>
        <p>
          The check tells us who someone is and that they are 18 or older. It does not look into their past, so please
          use your own judgement too.
        </p>
      </section>

      <section aria-labelledby="id-photos">
        <h2 id="id-photos">Your ID stays protected</h2>
        <ul>
          <li>We never store your full Aadhaar number.</li>
          <li>On our team, only the people who check IDs can open your photos.</li>
          <li>We delete the photos 30 days after the decision.</li>
        </ul>
        <p>
          The <Link to="/privacy">Privacy policy</Link> lists what we keep.
        </p>
      </section>

      <section aria-labelledby="number">
        <h2 id="number">Your number stays private</h2>
        <p>
          Phone numbers are hidden in chat until a client accepts a worker and the worker opens the contact.
        </p>
      </section>

      <section aria-labelledby="ratings">
        <h2 id="ratings">Ratings after a gig</h2>
        <p>When a gig is done, the client and the worker can rate each other.</p>
      </section>

      <section aria-labelledby="report">
        <h2 id="report">Report and block</h2>
        <ul>
          <li>Every gig, profile and chat has a Report button. Our team reviews reports.</li>
          <li>The person is not told who reported them.</li>
          <li>Block someone and you will not see each other&apos;s gigs or messages.</li>
        </ul>
      </section>

      <section aria-labelledby="data">
        <h2 id="data">Your data, your choice</h2>
        <p>
          You can download your data in the app. You can also{" "}
          <Link to="/delete-account">delete your account</Link>, and you have 7 days to change your mind.
        </p>
      </section>
    </div>
  );
}
