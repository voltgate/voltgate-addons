// Stile des Leitfadens: Inhalt der Schritte (nur Theme-Tokens)
import { css } from "lit";

export const guideStyles = css`
  .step {
    display: grid;
    grid-template-columns: minmax(0, 1fr);
    gap: var(--voltgate-space-4);
  }
  .step p {
    margin: 0;
  }
  .block {
    display: grid;
    grid-template-columns: minmax(0, 1fr);
    gap: var(--voltgate-space-2);
  }
  .step ul {
    display: grid;
    gap: var(--voltgate-space-2);
    margin: 0;
    padding-left: var(--voltgate-space-4);
  }
  .step ul.checks {
    padding: 0;
    list-style: none;
  }
  .check {
    display: flex;
    align-items: flex-start;
    gap: var(--voltgate-space-2);
  }
  .check voltgate-icon {
    margin-top: 3px;
    color: var(--voltgate-color-success);
  }
  .check[data-ok="false"] voltgate-icon {
    color: var(--voltgate-color-warning);
  }
  .between {
    display: flex;
    flex-wrap: wrap;
    justify-content: space-between;
    gap: var(--voltgate-space-2);
  }
  .days {
    display: flex;
    gap: 5px;
  }
  .days i {
    flex: 1;
    height: 10px;
    border-radius: var(--voltgate-radius-full);
    background: var(--voltgate-color-step-track);
  }
  .days i.full {
    background: var(--voltgate-color-primary);
  }
`;
