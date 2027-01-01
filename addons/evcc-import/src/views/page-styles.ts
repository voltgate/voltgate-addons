// Stile des Rahmens: Liste links, Inhalt rechts; unter 900 px eine Spalte mit Balken und entweder dem
// Inhalt oder der Liste
import { css } from "lit";

export const pageStyles = css`
  .guide {
    display: grid;
    grid-template-columns: 290px minmax(0, 1fr);
    align-items: start;
    gap: var(--voltgate-layout-gap);
  }
  .main {
    display: grid;
    grid-template-columns: minmax(0, 1fr);
    gap: var(--voltgate-layout-gap);
    min-width: 0;
  }
  .head {
    margin-bottom: var(--voltgate-space-4);
  }
  .head h2 {
    margin: 0;
    font-size: var(--voltgate-font-size-xl);
    font-weight: var(--voltgate-font-weight-heavy);
  }
  .head h2:focus {
    outline: none;
  }
  .foot {
    display: flex;
    justify-content: space-between;
    gap: var(--voltgate-space-2);
    margin-top: var(--voltgate-space-5);
    padding-top: var(--voltgate-space-3);
    border-top: 1px solid var(--voltgate-color-divider);
  }
  .progress {
    display: none;
  }
  @media (max-width: 899px) {
    .guide {
      grid-template-columns: minmax(0, 1fr);
    }
    .guide:not([data-list]) .list,
    .guide[data-list] .main,
    voltgate-badge[slot="actions"] {
      display: none;
    }
    .progress {
      display: grid;
      gap: var(--voltgate-space-2);
    }
    .progress > div {
      display: flex;
      align-items: center;
      justify-content: space-between;
    }
    .bar {
      gap: 4px;
    }
    .bar i {
      flex: 1;
      height: 5px;
      border-radius: var(--voltgate-radius-full);
      background: var(--voltgate-color-step-track);
    }
    .bar i[data-state="done"] {
      background: var(--voltgate-color-step-done);
    }
    .bar i[data-current] {
      background: var(--voltgate-color-primary);
    }
  }
`;
