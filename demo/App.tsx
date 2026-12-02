// @ts-nocheck - demo file for manually testing the extension
import styles from "./Button.module.css";
import * as card from "./Card.module.scss";

// 1. Cmd+click on `primary`, `my-btn`, `title`, `active` and `xs:p-0.5` below.
// 2. Delete the text after the dot / inside the quotes and trigger autocomplete.
export function App() {
  return (
    <div className={card.card}>
      <h1 className={card.title}>Title</h1>
      <button className={`${styles.button} ${styles.primary}`}>Go</button>
      <button className={styles["my-btn"]}>Dashed</button>
      <button className={styles["xs:p-0.5"]}>Escaped</button>
      <span className={card.active}>Nested</span>
    </div>
  );
}

// Autocomplete tests: put the cursor right after the `.` or `'`.
const a = styles.;
const b = styles[''];
const c = card.;
