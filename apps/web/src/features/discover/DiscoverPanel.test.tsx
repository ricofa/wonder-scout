import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { DiscoverPanel } from './DiscoverPanel';

describe('DiscoverPanel', () => {
  it('states clearly that the data is synthetic', () => {
    render(<DiscoverPanel />);

    expect(screen.getByRole('heading', { name: 'Discover talent.' })).toBeInTheDocument();
    expect(screen.getByRole('note')).toHaveTextContent('Synthetic demo data — not real player statistics.');
  });

  it('keeps the league fixed and offers the 2025/26 and 2026/27 seasons', () => {
    render(<DiscoverPanel />);

    expect(screen.getByLabelText('League')).toHaveValue('Premier League');
    expect(screen.getByRole('option', { name: '2025/26' })).toBeInTheDocument();
    expect(screen.getByRole('option', { name: '2026/27' })).toBeInTheDocument();
  });

  it('defaults the age filter to 18-23 and does not call it strict U23', () => {
    render(<DiscoverPanel />);

    expect(screen.getByLabelText('From')).toHaveValue(18);
    expect(screen.getByLabelText('To')).toHaveValue(23);
    expect(screen.queryByText(/U23/i)).not.toBeInTheDocument();
  });

  it('disables the primary action and sends nothing', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch');
    render(<DiscoverPanel />);

    const run = screen.getByRole('button', { name: 'Run scouting' });
    expect(run).toBeDisabled();
    // Neutral styling, not the emerald primary, so the unavailable action does not look active.
    expect(run.className).toContain('bg-muted');
    expect(run.className).not.toMatch(/(^|\s)bg-primary(\s|$)/);
    await userEvent.click(run);
    expect(fetchSpy).not.toHaveBeenCalled();
    fetchSpy.mockRestore();
  });

  it('shows a validation message when the age range is inverted', async () => {
    render(<DiscoverPanel />);

    const from = screen.getByLabelText('From');
    await userEvent.clear(from);
    await userEvent.type(from, '24');

    expect(await screen.findByText('The minimum age cannot be above the maximum.')).toBeInTheDocument();
  });

  it('shows the role catalog as unavailable rather than inventing roles', () => {
    render(<DiscoverPanel />);

    expect(screen.getByLabelText('Role')).toBeDisabled();
    expect(screen.getByRole('option', { name: 'Role catalog not available' })).toBeInTheDocument();
  });
});
