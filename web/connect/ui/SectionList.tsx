// The section list of a sectioned page: one in-page navigation down the left, a link a section, the
// shown section marked with `aria-current`. Library and Settings both draw their sections with it.

import type { ReactNode } from 'react';

/** One section: its address and its name, already in the page's language. */
export type SectionLink = { href: string; label: string };

export function SectionList(props: {
  id: string;
  /** The navigation's name, read by assistive technology. */
  label: string;
  sections: readonly SectionLink[];
  /** The address of the section on view. */
  current: string;
  /** One line under the list, such as the page's own rule. */
  foot?: ReactNode;
}) {
  return (
    <nav id={props.id} className="section-list" data-kit="section-list" aria-label={props.label}>
      <ul>
        {props.sections.map((section) => (
          <li key={section.href}>
            <a
              href={section.href}
              aria-current={section.href === props.current ? 'page' : undefined}
            >
              {section.label}
            </a>
          </li>
        ))}
      </ul>
      {props.foot}
    </nav>
  );
}
