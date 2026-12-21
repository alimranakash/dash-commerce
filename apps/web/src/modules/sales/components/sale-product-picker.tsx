"use client";

import { Check, ChevronDown, ImageIcon, Search } from "lucide-react";
import {
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type KeyboardEvent
} from "react";
import { formatSaleMoney, type SaleProductOption } from "../sale-scan";
import {
  matchedSaleVariant,
  SALE_PICKER_RESULT_LIMIT,
  saleProductCategories,
  saleProductPriceRange,
  saleProductStock,
  searchSaleProducts
} from "../sale-product-search";

type SaleProductPickerProps = {
  currency: string;
  /** Called with the product, and the option when the search named one outright. */
  onSelect: (productId: string, variantId: string | null) => void;
  /** A new number opens the list, so the form's Add product can open a line's. */
  openRequest?: number | undefined;
  products: readonly SaleProductOption[];
  value: string;
};

type PopoverPlace = Pick<CSSProperties, "bottom" | "left" | "maxHeight" | "top" | "width">;

/**
 * A sale line's product: a button showing the chosen product's picture, name,
 * category and SKU, which opens a searchable list with the same for every
 * product, plus its tags, price and stock.
 *
 * Three things keep it a drop-in for the `<select>` it replaced. The line still
 * posts `productId` from a real form field, required, so an empty line blocks
 * Save exactly as before; the search box has no name, so nothing half-typed is
 * ever posted. The list stays inside the sale form and is not a dialog, so a
 * barcode scanned while it is open is still the scanner's: the scan box's
 * listener puts the search back, rings the code up and takes focus, which
 * closes the list. And typing on the closed button does nothing, so a scanner
 * burst landing on it can never type itself into a search.
 *
 * The list is fixed to the viewport, because the cart's table scrolls sideways
 * and would clip anything hanging out of a cell.
 */
export function SaleProductPicker({
  currency,
  onSelect,
  openRequest,
  products,
  value
}: SaleProductPickerProps) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [category, setCategory] = useState<string | null>(null);
  const [active, setActive] = useState(0);
  const [place, setPlace] = useState<PopoverPlace | null>(null);
  const [invalid, setInvalid] = useState(false);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const popoverRef = useRef<HTMLDivElement>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLUListElement>(null);
  const listId = useId();
  const selected = useMemo(
    () => products.find((product) => product.id === value),
    [products, value]
  );
  const categories = useMemo(() => saleProductCategories(products), [products]);
  const showCategories =
    categories.length > 1 ||
    (categories.length === 1 && products.some((product) => !product.category));
  const matches = useMemo(
    () => (open ? searchSaleProducts(products, query, category) : []),
    [category, open, products, query]
  );
  const shown = matches.slice(0, SALE_PICKER_RESULT_LIMIT);
  const activeProduct = shown[active];

  const openList = useCallback(() => {
    const trigger = triggerRef.current?.getBoundingClientRect();

    // Placed before the first open render, so the search box exists to be focused.
    setPlace(trigger ? popoverPlace(trigger) : null);
    setOpen(true);
    setQuery("");
    setCategory(null);
    setActive(0);
  }, []);

  function closeList(returnFocus: boolean) {
    setOpen(false);
    setQuery("");
    setCategory(null);
    setPlace(null);

    if (returnFocus) {
      triggerRef.current?.focus();
    }
  }

  function choose(product: SaleProductOption) {
    const variant = matchedSaleVariant(product, query);

    if (product.id !== value || variant) {
      onSelect(product.id, variant?.id ?? null);
    }

    setInvalid(false);
    closeList(true);
  }

  // The form's Add product asks for this line's list by handing it a new number.
  useEffect(() => {
    if (openRequest) {
      openList();
    }
  }, [openList, openRequest]);

  // Opening lands on the chosen product when it is in view, else the first.
  // Only on opening: later keystrokes move the highlight themselves.
  useLayoutEffect(() => {
    if (!open) {
      return;
    }

    const index = searchSaleProducts(products, "", null)
      .slice(0, SALE_PICKER_RESULT_LIMIT)
      .findIndex((product) => product.id === value);

    setActive(Math.max(index, 0));
    searchRef.current?.focus();
  }, [open]);

  useLayoutEffect(() => {
    if (!open) {
      return;
    }

    function update(event?: Event) {
      // The list scrolling inside itself does not move the button.
      if (event?.target instanceof Node && popoverRef.current?.contains(event.target)) {
        return;
      }

      const trigger = triggerRef.current?.getBoundingClientRect();

      if (trigger) {
        setPlace(popoverPlace(trigger));
      }
    }

    update();
    window.addEventListener("resize", update);
    window.addEventListener("scroll", update, true);

    return () => {
      window.removeEventListener("resize", update);
      window.removeEventListener("scroll", update, true);
    };
  }, [open]);

  useEffect(() => {
    if (!open || !activeProduct) {
      return;
    }

    listRef.current
      ?.querySelector<HTMLElement>(`[data-product-id="${CSS.escape(activeProduct.id)}"]`)
      ?.scrollIntoView({ block: "nearest" });
  }, [activeProduct, open]);

  function onSearchKey(event: KeyboardEvent<HTMLInputElement>) {
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();

      if (shown.length) {
        const step = event.key === "ArrowDown" ? 1 : -1;
        setActive((current) => (current + step + shown.length) % shown.length);
      }
    } else if (event.key === "Enter") {
      event.preventDefault();

      if (activeProduct) {
        choose(activeProduct);
      }
    } else if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      closeList(true);
    }
  }

  function onTriggerKey(event: KeyboardEvent<HTMLButtonElement>) {
    // Enter is handled here because the form keeps Enter from pressing anything
    // that could save; Space and a click open it the ordinary way.
    if (event.key === "ArrowDown" || event.key === "Enter") {
      event.preventDefault();
      openList();
    }
  }

  const meta = selected ? productMeta(selected) : "";

  return (
    <div className={`sale-product-picker${invalid && !value ? " is-invalid" : ""}`}>
      {/* What the line posts. Not `hidden`, which the browser would not hold to `required`. */}
      <input
        aria-hidden="true"
        className="sale-product-picker-value"
        name="productId"
        onChange={() => undefined}
        onInvalid={() => setInvalid(true)}
        required
        tabIndex={-1}
        value={value}
      />
      <button
        aria-expanded={open}
        aria-haspopup="listbox"
        aria-label={selected ? `Product: ${selected.title}` : "Select product"}
        className="sale-product-picker-trigger"
        onClick={() => (open ? closeList(true) : openList())}
        onKeyDown={onTriggerKey}
        // Pressing the button of an open list keeps focus in the search, so the
        // list's own focus-leaving close does not race this click's.
        onMouseDown={(event) => {
          if (open) {
            event.preventDefault();
          }
        }}
        ref={triggerRef}
        type="button"
      >
        {selected ? (
          <>
            <ProductThumb small url={selected.imageUrl} />
            <span className="sale-product-picker-label">
              <span className="sale-product-picker-title">
                <span className="sale-product-picker-name">{selected.title}</span>
                {selected.archived ? (
                  <span className="sale-product-picker-badge">In trash</span>
                ) : null}
              </span>
              {meta ? <span className="sale-product-picker-meta">{meta}</span> : null}
            </span>
          </>
        ) : (
          <>
            <span aria-hidden="true" className="sale-product-picker-thumb is-small is-empty">
              <Search className="h-3.5 w-3.5" />
            </span>
            <span className="sale-product-picker-placeholder">Select product</span>
          </>
        )}
        <ChevronDown aria-hidden="true" className="sale-product-picker-chevron h-4 w-4" />
      </button>

      {open ? (
        <div
          className="sale-product-picker-popover"
          onBlur={(event) => {
            // Leaving for anything outside the list closes it; the window
            // losing focus does not, so it is still open on coming back.
            if (
              document.hasFocus() &&
              !(
                event.relatedTarget instanceof Node &&
                popoverRef.current?.contains(event.relatedTarget)
              )
            ) {
              closeList(false);
            }
          }}
          onMouseDown={(event) => {
            // Clicking a row, a chip or the scrollbar keeps the search focused.
            if (event.target !== searchRef.current) {
              event.preventDefault();
            }
          }}
          ref={popoverRef}
          style={place ?? undefined}
        >
          <div className="sale-product-picker-search">
            <Search aria-hidden="true" className="h-4 w-4" />
            <input
              aria-activedescendant={activeProduct ? optionId(listId, activeProduct.id) : undefined}
              aria-autocomplete="list"
              aria-controls={listId}
              aria-expanded="true"
              aria-label="Search products"
              autoComplete="off"
              onChange={(event) => {
                setQuery(event.target.value);
                setActive(0);
              }}
              onKeyDown={onSearchKey}
              placeholder="Search name, SKU, barcode, category or tag"
              ref={searchRef}
              role="combobox"
              spellCheck={false}
              type="text"
              value={query}
            />
          </div>

          {showCategories ? (
            <div aria-label="Category" className="sale-product-picker-chips" role="group">
              {[null, ...categories].map((name) => (
                <button
                  aria-pressed={category === name}
                  key={name ?? ""}
                  onClick={() => {
                    setCategory(name);
                    setActive(0);
                  }}
                  tabIndex={-1}
                  type="button"
                >
                  {name ?? "All"}
                </button>
              ))}
            </div>
          ) : null}

          <ul
            aria-label="Products"
            className="sale-product-picker-list"
            id={listId}
            ref={listRef}
            role="listbox"
          >
            {shown.map((product, index) => {
              const stock = saleProductStock(product);
              const price = saleProductPriceRange(product);
              const tags = product.tags ?? [];
              const productMetaText = productMeta(product);

              return (
                <li
                  aria-selected={product.id === value}
                  className="sale-product-picker-option"
                  data-active={index === active ? "true" : undefined}
                  data-archived={product.archived ? "true" : undefined}
                  data-product-id={product.id}
                  id={optionId(listId, product.id)}
                  key={product.id}
                  onClick={() => choose(product)}
                  onMouseMove={() => {
                    if (index !== active) {
                      setActive(index);
                    }
                  }}
                  role="option"
                >
                  <ProductThumb url={product.imageUrl} />
                  <span className="sale-product-picker-label">
                    <span className="sale-product-picker-title">
                      <span className="sale-product-picker-name">{product.title}</span>
                      {product.archived ? (
                        <span className="sale-product-picker-badge">In trash</span>
                      ) : null}
                    </span>
                    {productMetaText ? (
                      <span className="sale-product-picker-meta">{productMetaText}</span>
                    ) : null}
                    {tags.length ? (
                      <span className="sale-product-picker-tags">
                        {tags.slice(0, 2).map((tag) => (
                          <span key={tag}>{tag}</span>
                        ))}
                        {tags.length > 2 ? <span>+{tags.length - 2}</span> : null}
                      </span>
                    ) : null}
                  </span>
                  <span className="sale-product-picker-figures">
                    <span className="sale-product-picker-price">
                      {price.min === price.max
                        ? formatSaleMoney(price.min, currency)
                        : `${formatSaleMoney(price.min, currency)} – ${formatSaleMoney(price.max, currency)}`}
                    </span>
                    <span
                      className="sale-product-picker-stock"
                      data-out={stock.units <= 0 ? "true" : undefined}
                    >
                      {stockLabel(stock)}
                    </span>
                  </span>
                  {product.id === value ? (
                    <Check aria-hidden="true" className="sale-product-picker-check h-4 w-4" />
                  ) : null}
                </li>
              );
            })}
          </ul>

          {shown.length ? null : (
            <p className="sale-product-picker-empty">
              {products.length
                ? `No product matches${query.trim() ? ` “${query.trim()}”` : ""}${category ? ` in ${category}` : ""}.`
                : "No products yet. Add one under Products first."}
            </p>
          )}

          <p className="sale-product-picker-footer">
            <span>
              {matches.length > shown.length
                ? `Showing ${shown.length} of ${matches.length} — type to narrow it down`
                : `${matches.length} ${matches.length === 1 ? "product" : "products"}`}
            </span>
            <span aria-hidden="true">↑↓ move · Enter add · Esc close</span>
          </p>
        </div>
      ) : null}
    </div>
  );
}

/** The product's picture, or a placeholder when it has none or it fails to load. */
function ProductThumb({
  small = false,
  url
}: {
  small?: boolean;
  url?: string | null | undefined;
}) {
  const [failed, setFailed] = useState(false);
  const className = `sale-product-picker-thumb${small ? " is-small" : ""}`;

  if (!url || failed) {
    return (
      <span aria-hidden="true" className={`${className} is-empty`}>
        <ImageIcon className={small ? "h-3.5 w-3.5" : "h-4 w-4"} />
      </span>
    );
  }

  return (
    <span aria-hidden="true" className={className}>
      <img alt="" decoding="async" loading="lazy" onError={() => setFailed(true)} src={url} />
    </span>
  );
}

function productMeta(product: SaleProductOption) {
  return [product.category, product.brand, product.sku ? `SKU ${product.sku}` : null]
    .filter(Boolean)
    .join(" · ");
}

function stockLabel({ options, units }: { options: number; units: number }) {
  const stock = units > 0 ? `${units} in stock` : "Out of stock";

  return options
    ? `${options} ${options === 1 ? "option" : "options"} · ${stock.toLowerCase()}`
    : stock;
}

function optionId(listId: string, productId: string) {
  return `${listId}-${productId}`;
}

const POPOVER_GAP = 4;
const VIEWPORT_MARGIN = 8;

/**
 * Under the button, at least 420px wide and never past the viewport's edge;
 * above it instead when there is not room for a useful list below.
 */
function popoverPlace(trigger: DOMRect): PopoverPlace {
  const viewportWidth = window.innerWidth;
  const viewportHeight = window.innerHeight;
  const width = Math.min(Math.max(trigger.width, 420), viewportWidth - VIEWPORT_MARGIN * 2);
  const left = Math.max(
    VIEWPORT_MARGIN,
    Math.min(trigger.left, viewportWidth - width - VIEWPORT_MARGIN)
  );
  const below = viewportHeight - trigger.bottom - VIEWPORT_MARGIN - POPOVER_GAP;
  const above = trigger.top - VIEWPORT_MARGIN - POPOVER_GAP;

  if (below < 320 && above > below) {
    return {
      bottom: viewportHeight - trigger.top + POPOVER_GAP,
      left,
      maxHeight: Math.min(440, above),
      width
    };
  }

  return {
    left,
    maxHeight: Math.min(440, Math.max(below, 200)),
    top: trigger.bottom + POPOVER_GAP,
    width
  };
}
