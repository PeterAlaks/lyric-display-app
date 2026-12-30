const VALID_PLACEMENTS = ['top', 'bottom', 'left', 'right'];

const FALLBACK_ORDERS = {
  top: ['top', 'bottom', 'right', 'left'],
  bottom: ['bottom', 'top', 'right', 'left'],
  left: ['left', 'right', 'top', 'bottom'],
  right: ['right', 'left', 'top', 'bottom'],
};

const clamp = (value, min, max) => Math.min(Math.max(value, min), max);

const finiteOr = (value, fallback) => (
  Number.isFinite(Number(value)) ? Number(value) : fallback
);

export function getTooltipPosition({
  anchor,
  anchorRect,
  tooltipWidth,
  tooltipHeight,
  viewportWidth,
  viewportHeight,
  preferred = 'top',
  gap = 8,
  padding = 8,
}) {
  const safePadding = Math.max(0, finiteOr(padding, 8));
  const safeGap = Math.max(0, finiteOr(gap, 8));
  const safeViewportWidth = Math.max(safePadding * 2, finiteOr(viewportWidth, 0));
  const safeViewportHeight = Math.max(safePadding * 2, finiteOr(viewportHeight, 0));
  const width = Math.max(0, finiteOr(tooltipWidth, 0));
  const height = Math.max(0, finiteOr(tooltipHeight, 0));
  const hasAnchorRect = anchorRect
    && ['left', 'top', 'right', 'bottom'].every((key) => Number.isFinite(Number(anchorRect[key])));
  const anchorLeft = hasAnchorRect ? Number(anchorRect.left) : finiteOr(anchor?.x, safeViewportWidth / 2);
  const anchorRight = hasAnchorRect ? Number(anchorRect.right) : anchorLeft;
  const anchorTop = hasAnchorRect ? Number(anchorRect.top) : finiteOr(anchor?.y, safeViewportHeight / 2);
  const anchorBottom = hasAnchorRect ? Number(anchorRect.bottom) : anchorTop;
  const anchorX = clamp(
    (anchorLeft + anchorRight) / 2,
    safePadding,
    Math.max(safePadding, safeViewportWidth - safePadding)
  );
  const anchorY = clamp(
    (anchorTop + anchorBottom) / 2,
    safePadding,
    Math.max(safePadding, safeViewportHeight - safePadding)
  );
  const normalizedPreferred = VALID_PLACEMENTS.includes(preferred) ? preferred : 'top';

  const candidates = {
    top: {
      left: anchorX - width / 2,
      top: anchorTop - safeGap - height,
      room: anchorTop - safePadding,
      requiredRoom: height + safeGap,
    },
    bottom: {
      left: anchorX - width / 2,
      top: anchorBottom + safeGap,
      room: safeViewportHeight - safePadding - anchorBottom,
      requiredRoom: height + safeGap,
    },
    left: {
      left: anchorLeft - safeGap - width,
      top: anchorY - height / 2,
      room: anchorLeft - safePadding,
      requiredRoom: width + safeGap,
    },
    right: {
      left: anchorRight + safeGap,
      top: anchorY - height / 2,
      room: safeViewportWidth - safePadding - anchorRight,
      requiredRoom: width + safeGap,
    },
  };

  const orderedPlacements = FALLBACK_ORDERS[normalizedPreferred];
  const placement = orderedPlacements.find((name) => (
    candidates[name].room >= candidates[name].requiredRoom
  )) || orderedPlacements.reduce((best, name) => {
    const overflow = Math.max(0, candidates[name].requiredRoom - candidates[name].room);
    const bestOverflow = Math.max(0, candidates[best].requiredRoom - candidates[best].room);
    return overflow < bestOverflow ? name : best;
  }, orderedPlacements[0]);

  const candidate = candidates[placement];
  const maxLeft = Math.max(safePadding, safeViewportWidth - width - safePadding);
  const maxTop = Math.max(safePadding, safeViewportHeight - height - safePadding);

  return {
    left: clamp(candidate.left, safePadding, maxLeft),
    top: clamp(candidate.top, safePadding, maxTop),
    placement,
  };
}

// Places a dropdown menu (a header plus a scrolling list) against its trigger. It opens below
// when the full list fits there, otherwise on the side with more room, shrinking the list to fit.
// Above the trigger it is anchored by its bottom edge so a short, filtered list stays attached.
export function getAnchoredMenuPlacement({
  anchorRect,
  viewportWidth,
  viewportHeight,
  minWidth = 0,
  headerHeight = 0,
  preferredListHeight,
  minListHeight = 0,
  gap = 6,
  padding = 8,
}) {
  const safeViewportWidth = finiteOr(viewportWidth, 0);
  const safeViewportHeight = finiteOr(viewportHeight, 0);
  const maxWidth = Math.max(0, safeViewportWidth - padding * 2);
  const width = Math.min(Math.max(finiteOr(anchorRect.width, 0), minWidth), maxWidth);

  let left = finiteOr(anchorRect.left, padding);
  if (left + width > safeViewportWidth - padding) {
    left = finiteOr(anchorRect.right, left + width) - width;
  }
  left = clamp(left, padding, Math.max(padding, safeViewportWidth - padding - width));

  const spaceBelow = safeViewportHeight - anchorRect.bottom - gap - padding;
  const spaceAbove = anchorRect.top - gap - padding;
  const fullHeight = headerHeight + preferredListHeight;
  const side = spaceBelow >= fullHeight || spaceBelow >= spaceAbove ? 'bottom' : 'top';
  const available = side === 'bottom' ? spaceBelow : spaceAbove;
  const listHeight = Math.max(
    Math.min(minListHeight, preferredListHeight),
    Math.min(preferredListHeight, available - headerHeight)
  );

  return side === 'bottom'
    ? { side, left, width, top: anchorRect.bottom + gap, listHeight }
    : { side, left, width, bottom: safeViewportHeight - anchorRect.top + gap, listHeight };
}
