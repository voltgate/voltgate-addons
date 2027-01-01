// Gemeinsame Stile der Seite und des Imports (nur Theme-Tokens)
import { css } from "lit";

export const importStyles = css`
  :host {
    display: block;
    color: var(--voltgate-color-text);
  }
  .stack {
    display: grid;
    gap: var(--voltgate-space-3);
  }
  [hidden] {
    display: none !important;
  }
  p {
    margin: 0 0 var(--voltgate-space-2);
  }
  h3 {
    margin: 0;
    font-size: var(--voltgate-font-size-card-title);
  }
  .stack > p {
    margin: 0;
  }
  .steps {
    display: grid;
    gap: var(--voltgate-space-2);
    margin: 0;
    padding-left: var(--voltgate-space-4);
  }
  summary {
    color: var(--voltgate-color-primary);
    cursor: pointer;
  }
  details[open] summary {
    margin-bottom: var(--voltgate-space-2);
  }
  .hint {
    color: var(--voltgate-color-muted);
    font-size: var(--voltgate-font-size-sm);
  }
  .error {
    color: var(--voltgate-color-danger);
  }
  .actions {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: var(--voltgate-space-2);
  }
  .rows {
    display: grid;
    gap: var(--voltgate-space-2);
    margin: 0;
    padding: 0;
    list-style: none;
  }
  .row {
    display: grid;
    grid-template-columns: minmax(10rem, 1fr) minmax(10rem, 14rem);
    align-items: center;
    gap: var(--voltgate-space-1) var(--voltgate-space-3);
    padding-bottom: var(--voltgate-space-2);
    border-bottom: 1px solid var(--voltgate-color-border);
  }
  .row strong {
    display: block;
  }
  select,
  input[type="file"] {
    font: inherit;
    min-height: 40px;
    max-width: 100%;
    color: var(--voltgate-color-text);
  }
  select {
    padding: 0 var(--voltgate-space-2);
    border: 1px solid var(--voltgate-color-border);
    border-radius: var(--voltgate-radius-md);
    background: var(--voltgate-color-surface);
  }
  select:focus-visible,
  input:focus-visible {
    outline: 2px solid var(--voltgate-color-primary);
    outline-offset: 2px;
  }
  .table {
    overflow-x: auto;
  }
  table {
    width: 100%;
    border-collapse: collapse;
    font-size: var(--voltgate-font-size-sm);
  }
  th,
  td {
    padding: var(--voltgate-space-1) var(--voltgate-space-2);
    border-bottom: 1px solid var(--voltgate-color-border);
    text-align: left;
  }
  td.num,
  th.num {
    text-align: right;
    font-variant-numeric: tabular-nums;
  }
  progress {
    width: 100%;
  }
  ul.report {
    margin: 0 0 var(--voltgate-space-2);
    padding-left: var(--voltgate-space-4);
  }
  @media (max-width: 30rem) {
    .row {
      grid-template-columns: 1fr;
    }
  }
`;
