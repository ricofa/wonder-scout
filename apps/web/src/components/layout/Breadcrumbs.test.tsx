import { cleanup, render, screen, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { Breadcrumbs } from './Breadcrumbs';

const RUN = '0b1c2d3e-4f5a-4b6c-8d7e-9f0a1b2c3d4e';
const PLAYER = '11111111-1111-4111-8111-111111111111';

function trail(pathname: string) {
  cleanup();
  render(<Breadcrumbs pathname={pathname} />);
  return within(screen.getByRole('navigation', { name: 'Breadcrumb' })).getAllByRole('listitem').map((li) => li.textContent?.replace(/^\//, ''));
}

describe('Breadcrumbs', () => {
  it('shows readable labels for investigation and player ids, never the raw id', () => {
    expect(trail(`/scouting/${RUN}`)).toEqual(['History', 'Investigation']);
    expect(trail(`/players/${PLAYER}`)).toEqual(['Players', 'Player']);
    expect(document.body.textContent).not.toContain(RUN);
  });

  it('keeps section labels and marks the current page', () => {
    render(<Breadcrumbs pathname="/compare" />);
    expect(screen.getByText('Compare')).toHaveAttribute('aria-current', 'page');
  });

  it('renders nothing on the root path', () => {
    const { container } = render(<Breadcrumbs pathname="/" />);
    expect(container).toBeEmptyDOMElement();
  });
});
