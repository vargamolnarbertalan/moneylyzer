/** On every page of the online demo (src/demo.ts): nothing on screen is real, and where to get the real thing. */
export function DemoBar() {
  return (
    <p className="demo-bar">
      <span>
        <b>Online demo.</b> Invented companies, prices and answers.
      </span>
      <a className="btn small" href="https://github.com/vargamolnarbertalan/moneylyzer#run-it">
        Run your own
      </a>
    </p>
  );
}
