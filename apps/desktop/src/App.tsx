import { CURRENCY, type Currency } from "@money-monkeys/core";

const currency: Currency = CURRENCY;

export default function App() {
  return (
    <main className="shell">
      <section className="welcome" aria-labelledby="welcome-title">
        <p className="eyebrow">PERSONAL FINANCE</p>
        <h1 id="welcome-title">Money Monkeys</h1>
        <p>Upcoming bills and monthly cash flow.</p>
        <p className="status">Desktop shell · Currency: {currency}</p>
      </section>
    </main>
  );
}
