import { Link } from "react-router";
import { Faq, type Question } from "./Faq";
import { SupportContact } from "./LiveData";

const GROUPS: Array<{ id: string; title: string; items: Question[] }> = [
  {
    id: "clients",
    title: "For clients",
    items: [
      {
        q: "How do I post a gig?",
        a: "Pass the ID check in the app. Then say what you need, when, where, and what you will pay.",
      },
      {
        q: "How do I choose a worker?",
        a: "Workers who are interested apply to your gig. Look at their profile and ratings, then accept the one you want.",
      },
      {
        q: "Can I cancel a gig?",
        a: "Yes, in the app. Everyone who applied is told that the gig is cancelled.",
      },
      {
        q: "What is a boost?",
        a: "An optional paid extra that shows your gig to more workers. You can use Gigssy without it.",
      },
    ],
  },
  {
    id: "workers",
    title: "For workers",
    items: [
      {
        q: "What do I need before I can apply?",
        a: (
          <>
            You need to pass the ID check and have an active plan. See <Link to="/pricing">Pricing</Link>.
          </>
        ),
      },
      { q: "When can I open the client's contact?", a: "After the client accepts you. It is free." },
      {
        q: "The client did not pay me. What can I do?",
        a: "Gigssy does not hold the pay for the work. Report a problem with the gig in the app. Tell us what was agreed and what you received.",
      },
      {
        q: "What if I can't go to a gig?",
        a: "Tell the client as early as you can and withdraw in the app. Not turning up after you are accepted counts against your account.",
      },
    ],
  },
  {
    id: "payments",
    title: "Payments",
    items: [
      { q: "Do I pay for each contact?", a: "No. Your plan lets you apply, and the contact is free once a client accepts you." },
      {
        q: "I paid, but my plan days are not there",
        a: "Open Profile, then My plan. If the money left your account, the days are added within a few minutes, or the money is sent back.",
      },
      {
        q: "When do I get money back?",
        a: (
          <>
            For example, when a payment is taken twice. Read <Link to="/refunds">Refunds</Link>.
          </>
        ),
      },
    ],
  },
  {
    id: "account",
    title: "Your account",
    items: [
      {
        q: "My ID check was refused",
        a: "Open Profile, then the ID check. You can see the reason there and send it again.",
      },
      {
        q: "Someone made me feel unsafe",
        a: "Leave first, and call 112 if you are in danger. Then report the person in the app. They are not told who reported them.",
      },
      {
        q: "How do I delete my account?",
        a: (
          <>
            In the app, open Profile, then Privacy. No app? Use the{" "}
            <Link to="/delete-account">Delete account</Link> page. You have 7 days to change your mind.
          </>
        ),
      },
    ],
  },
];

export function HelpPage() {
  return (
    <div className="ps-wrap ps-page">
      <h1>Help</h1>
      <p className="ps-lead">Short answers for clients and workers.</p>
      {GROUPS.map((g) => (
        <section key={g.id} aria-labelledby={g.id}>
          <h2 id={g.id}>{g.title}</h2>
          <Faq items={g.items} />
        </section>
      ))}
      <SupportContact />
    </div>
  );
}
