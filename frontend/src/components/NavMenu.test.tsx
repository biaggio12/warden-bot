import { fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expect, it } from 'vitest';
import NavMenu from './NavMenu';

const menu = () =>
  render(
    <NavMenu
      href="#stats"
      label="Stats"
      current
      className=""
      items={[
        { href: '#stats', label: 'Wardens', current: true },
        { href: '#stats-nemesis', label: 'Nemesis', current: false },
      ]}
    >
      Stats
    </NavMenu>,
  );
const nemesis = () => screen.queryByRole('link', { name: 'Nemesis' });

it('unfolds on hover and folds when the mouse leaves', async () => {
  const user = userEvent.setup();
  menu();
  expect(nemesis()).not.toBeInTheDocument();

  await user.hover(screen.getByRole('link', { name: 'Stats' }));
  expect(nemesis()).toHaveAttribute('href', '#stats-nemesis');
  // As browsers report it: leaving the tab for the list under it, then for the page.
  fireEvent.pointerOut(screen.getByRole('link', { name: 'Stats' }), { pointerType: 'mouse', relatedTarget: nemesis() });
  expect(nemesis()).toBeInTheDocument();
  fireEvent.pointerOut(nemesis()!, { pointerType: 'mouse', relatedTarget: document.body });
  expect(nemesis()).not.toBeInTheDocument();
});

it('unfolds on keyboard focus and folds with Escape', async () => {
  const user = userEvent.setup();
  menu();

  await user.tab();
  expect(nemesis()).toBeInTheDocument();
  await user.keyboard('{Escape}');
  expect(nemesis()).not.toBeInTheDocument();
});

it('unfolds on the first tap of a touch screen and opens the tab on the second', () => {
  menu();
  const tab = screen.getByRole('link', { name: 'Stats' });
  const tap = () => {
    fireEvent.pointerDown(tab, { pointerType: 'touch' });
    return fireEvent.click(tab);
  };

  expect(tap()).toBe(false); // the link is not followed
  expect(nemesis()).toBeInTheDocument();
  expect(tap()).toBe(true);
  expect(nemesis()).not.toBeInTheDocument();

  tap();
  fireEvent.pointerDown(document.body);
  expect(nemesis()).not.toBeInTheDocument();
});
