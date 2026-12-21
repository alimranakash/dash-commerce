/**
 * Sale product picker check.
 *
 * There is no test runner in this repo, so this is the executable check for the
 * product picker on a sale line at /dashboard/sales/new and on an edited sale:
 * the searchable list with each product's picture, category, brand, tags, price
 * and stock that replaced the plain product `<select>`.
 *
 * Covers:
 * - search: name, SKU, barcode, category, brand, tag and an option's name, SKU
 *   or barcode all find a product; every word typed must match, in any order,
 *   regardless of case or accents;
 * - ranking: an exact code first, then a name that starts with the query, then
 *   one holding every word, then the rest; the trash always last;
 * - the category filter, and picking an option by typing its exact code;
 * - what the pages send the picker: the first picture, the category, brand and
 *   tags, and nothing else — no cost price;
 * - the brand/tag read is scoped to the store on both sides of its join;
 * - the picker is still a drop-in for the `<select>`: it posts `productId` and
 *   nothing else, from a field that is `required`, and it is not a dialog or a
 *   portal, so a barcode scanned while it is open is still the scanner's.
 *
 * Run with: npm run verify:sale-product-picker
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
  matchedSaleVariant,
  normalizeSaleSearch,
  SALE_PICKER_RESULT_LIMIT,
  saleProductCategories,
  saleProductPriceRange,
  saleProductStock,
  searchSaleProducts
} from "../apps/web/src/modules/sales/sale-product-search";
import { toSaleProductOptions } from "../apps/web/src/modules/sales/sale-products";
import type { SaleProductOption } from "../apps/web/src/modules/sales/sale-scan";

let failures = 0;

function check(label: string, passed: boolean, detail = "") {
  if (passed) {
    console.log(`  ok   ${label}`);
    return;
  }

  failures += 1;
  console.log(`  FAIL ${label}${detail ? ` — ${detail}` : ""}`);
}

function section(title: string) {
  console.log(`\n=== ${title} ===`);
}

const root = process.cwd();
const read = (path: string) => readFileSync(join(root, path), "utf8");
const ids = (products: readonly SaleProductOption[]) => products.map((product) => product.id).join(",");

function product(id: string, patch: Partial<SaleProductOption> = {}): SaleProductOption {
  return { id, price: "100.00", stockQuantity: 5, title: id, ...patch };
}

const catalogue: SaleProductOption[] = [
  product("hoodie", {
    brand: "Northwind",
    category: "Clothing",
    sku: "HD-01",
    tags: ["Winter", "Bestseller"],
    title: "Classic Hoodie",
    variants: [
      { barcode: "2000000000015", continueSelling: false, id: "hoodie-black-m", price: "1200.00", sku: "HD-01-BLK-M", stockQuantity: 3, title: "Black / M" },
      { barcode: "2000000000022", continueSelling: false, id: "hoodie-grey-l", price: "1350.00", sku: "HD-01-GRY-L", stockQuantity: 0, title: "Grey / L" }
    ]
  }),
  product("mug", { barcode: "8901234567890", category: "Kitchen", sku: "MUG-01", title: "Ceramic Mug" }),
  product("holder", { category: "Kitchen", title: "MUG-01 holder" }),
  product("latte", { category: "Café", title: "Café Latte" }),
  product("mug-old", { archived: true, category: "Kitchen", sku: "MUG-00", title: "Mug (old)" }),
  product("travel-mug", { title: "Travel mug" })
];

section("1. Every word typed must match somewhere, in any order");
{
  check("an empty search lists the catalogue in its own order, the trash last", ids(searchSaleProducts(catalogue, "")) === "hoodie,mug,holder,latte,travel-mug,mug-old");
  check("by name", ids(searchSaleProducts(catalogue, "ceramic")) === "mug");
  check("by the product's SKU", ids(searchSaleProducts(catalogue, "hd-01")).startsWith("hoodie"));
  check("by the product's barcode", ids(searchSaleProducts(catalogue, "8901234567890")) === "mug");
  check("by category", ids(searchSaleProducts(catalogue, "kitchen")) === "mug,holder,mug-old");
  check("by brand", ids(searchSaleProducts(catalogue, "northwind")) === "hoodie");
  check("by tag", ids(searchSaleProducts(catalogue, "bestseller")) === "hoodie");
  check("by an option's name", ids(searchSaleProducts(catalogue, "grey")) === "hoodie");
  check("by an option's SKU", ids(searchSaleProducts(catalogue, "HD-01-BLK-M")) === "hoodie");
  check("by an option's barcode", ids(searchSaleProducts(catalogue, "2000000000022")) === "hoodie");
  check("words in any order, across name and option", ids(searchSaleProducts(catalogue, "black hoodie")) === "hoodie");
  check("every word must match: two products' words find neither", searchSaleProducts(catalogue, "hoodie ceramic").length === 0);
  check("case, accents and extra spaces are folded", ids(searchSaleProducts(catalogue, "  CAFE   latte ")) === "latte");
  check("normalising is what the index uses", normalizeSaleSearch("Café  LATTE ") === "cafe latte");
  check("nothing matching finds nothing", searchSaleProducts(catalogue, "zzz").length === 0);
}

section("2. Best match first, the trash always last");
{
  check(
    "an exact SKU beats a name that merely starts with it",
    ids(searchSaleProducts(catalogue, "mug-01")) === "mug,holder"
  );
  check(
    "a name that starts with the query beats one that only contains it",
    ids(searchSaleProducts(catalogue, "mug")) === "holder,mug,travel-mug,mug-old",
    ids(searchSaleProducts(catalogue, "mug"))
  );
  check(
    "a trashed product comes after the rest even when its own code is exact",
    ids(searchSaleProducts([...catalogue, product("cup", { title: "MUG-00 cup" })], "mug-00")) === "cup,mug-old"
  );
  const many = Array.from({ length: SALE_PICKER_RESULT_LIMIT + 25 }, (_, index) => product(`p${index}`, { title: `Item ${index}` }));
  check("a long catalogue is all searchable; the picker draws the first page of it", searchSaleProducts(many, "item").length === many.length && SALE_PICKER_RESULT_LIMIT === 60);
  const renamed = { ...catalogue[1]!, title: "Steel Mug" };
  check("a catalogue the page sends again is searched as sent, not as remembered", ids(searchSaleProducts([renamed], "steel")) === "mug" && searchSaleProducts([renamed], "ceramic").length === 0);
}

section("3. Category filter, and an option named outright");
{
  check("the filter's categories are the catalogue's own, once each, sorted", JSON.stringify(saleProductCategories(catalogue)) === JSON.stringify(["Café", "Clothing", "Kitchen"]));
  check("a category narrows the list", ids(searchSaleProducts(catalogue, "", "Kitchen")) === "mug,holder,mug-old");
  check("and combines with a search", ids(searchSaleProducts(catalogue, "ceramic", "Kitchen")) === "mug" && searchSaleProducts(catalogue, "ceramic", "Clothing").length === 0);
  const hoodie = catalogue[0]!;
  check("an option's exact SKU picks that option", matchedSaleVariant(hoodie, "hd-01-blk-m")?.id === "hoodie-black-m");
  check("an option's exact barcode picks that option", matchedSaleVariant(hoodie, " 2000000000022 ")?.id === "hoodie-grey-l");
  check("a partial code picks no option", matchedSaleVariant(hoodie, "HD-01-BLK") === null);
  check("the product's own SKU picks no option, which the cashier then chooses", matchedSaleVariant(hoodie, "HD-01") === null);
  check("a name picks no option", matchedSaleVariant(hoodie, "black") === null && matchedSaleVariant(hoodie, "") === null);
}

section("4. Price and stock as the list shows them");
{
  const hoodie = catalogue[0]!;
  check("a product with options is priced from them, lowest to highest", JSON.stringify(saleProductPriceRange(hoodie)) === JSON.stringify({ max: 1350, min: 1200 }));
  check("one without is its own price", JSON.stringify(saleProductPriceRange(catalogue[1]!)) === JSON.stringify({ max: 100, min: 100 }));
  check("its stock is its options', summed", JSON.stringify(saleProductStock(hoodie)) === JSON.stringify({ options: 2, units: 3 }));
  check(
    "an option oversold below zero does not hide another's stock",
    saleProductStock({ ...hoodie, variants: [{ ...hoodie.variants![0]!, stockQuantity: -4 }, { ...hoodie.variants![1]!, stockQuantity: 2 }] }).units === 2
  );
  check("one without options is its own count", JSON.stringify(saleProductStock(catalogue[1]!)) === JSON.stringify({ options: 0, units: 5 }));
}

section("5. What the pages send the picker, and nothing more");
{
  const row = {
    barcode: "8901234567890",
    category: { id: "cat-1", name: "Kitchen", storeId: "store-1" },
    costPrice: { toString: () => "40.00" },
    id: "mug",
    images: [{ url: "/uploads/stores/store-1/mug-front.jpg" }, { url: "/uploads/stores/store-1/mug-back.jpg" }],
    price: { toString: () => "100.00" },
    sku: "MUG-01",
    status: "DRAFT",
    stockQuantity: 5,
    title: "Ceramic Mug"
  };
  const bare = { ...row, category: null, id: "bare", images: [] };
  const [mapped, plain] = toSaleProductOptions(
    [row, bare] as unknown as Parameters<typeof toSaleProductOptions>[0],
    new Map(),
    new Map([["mug", { brand: "Northwind", tags: ["Gift", "Kitchen"] }]])
  );

  check("the first picture is the one shown", mapped?.imageUrl === "/uploads/stores/store-1/mug-front.jpg");
  check("the category is its name, the brand and tags come from the store's taxonomy", mapped?.category === "Kitchen" && mapped.brand === "Northwind" && JSON.stringify(mapped.tags) === '["Gift","Kitchen"]');
  check("a product with none of them shows none", plain?.imageUrl === null && plain.category === null && plain.brand === null && JSON.stringify(plain.tags) === "[]");
  check(
    "exactly these fields reach the browser — no cost price, no category or image row",
    JSON.stringify(Object.keys(mapped ?? {}).sort()) ===
      JSON.stringify(["archived", "barcode", "brand", "category", "id", "imageUrl", "price", "sku", "stockQuantity", "tags", "title", "variants"]),
    JSON.stringify(Object.keys(mapped ?? {}).sort())
  );
  check("without a taxonomy map the pages still get a catalogue", toSaleProductOptions([row] as unknown as Parameters<typeof toSaleProductOptions>[0], new Map())[0]?.brand === null);

  const taxonomy = read("apps/web/src/modules/products/product-taxonomy.service.ts");
  const read_ = taxonomy.slice(taxonomy.indexOf("export async function getProductTaxonomyNamesByProduct("));
  const query = read_.slice(0, read_.indexOf("return names;"));
  check(
    "the brand and tag read is scoped to the store on both sides of its join",
    query.includes('WHERE assignment."storeId" = $1') && query.includes('AND taxonomy."storeId" = $1') && query.includes("await ensureProductTaxonomySchema();")
  );
  check("and reads only brands and tags", query.includes(`taxonomy."type" IN ('TAG', 'BRAND')`));

  for (const path of ["apps/web/src/app/dashboard/sales/new/page.tsx", "apps/web/src/app/dashboard/sales/[saleId]/edit/page.tsx"]) {
    const page = read(path);
    check(
      `${path} reads the store's brands and tags and hands them to the catalogue`,
      page.includes("getProductTaxonomyNamesByProduct(store.id)") &&
        page.includes("toSaleProductOptions(products, variantsByProduct, taxonomyByProduct)")
    );
  }
}

section("6. A drop-in for the <select>: same field, same form, still the scanner's");
{
  const picker = read("apps/web/src/modules/sales/components/sale-product-picker.tsx");
  const form = read("apps/web/src/modules/sales/components/sale-form.tsx");
  const search = read("apps/web/src/modules/sales/sale-product-search.ts");
  const names = [...picker.matchAll(/\bname="([^"]+)"/g)].map((match) => match[1]);
  const field = picker.slice(picker.lastIndexOf("<input", picker.indexOf('name="productId"')), picker.indexOf("/>", picker.indexOf('name="productId"')));

  check("the picker posts productId and nothing else — the search box has no name", JSON.stringify(names) === '["productId"]', JSON.stringify(names));
  check(
    "from a field the browser holds to required, so an empty line still blocks Save",
    field.includes("required") && !field.includes('type="hidden"') && !field.includes("readOnly") && !field.includes("disabled")
  );
  check("the field posts the line's product", field.includes("value={value}"));
  check(
    "the list is not a dialog, so the scanner still takes a scan while it is open",
    !/role="(dialog|alertdialog)"|aria-modal|<dialog/.test(picker)
  );
  check("nor a portal, so it stays inside the sale form the scanner listens to", !picker.includes("createPortal"));
  const triggerKeys = picker.slice(picker.indexOf("function onTriggerKey("), picker.indexOf("const meta ="));
  check("typing on the closed button never types into the search, so a scan cannot land there", !triggerKeys.includes("setQuery"));
  check("the search module has no React or DOM in it", !/from "react"|document\.|window\./.test(search));
  check(
    "the sale form uses the picker, and the old product <select> is gone",
    form.includes("<SaleProductPicker") && !/<select[^>]*name="productId"/.test(form)
  );
  check(
    "a line's option still posts beside it, blank when there is none, so the posted lists line up",
    form.includes('<input name="variantId" type="hidden" value="" />') && form.includes('name="variantId"')
  );
  check(
    "an option picked by its code is priced as that option",
    form.includes("unitPrice: variant?.price ?? product?.price ?? \"0.00\"") && form.includes("variantId: variant?.id ?? \"\"")
  );
  check("Add product opens a line still waiting for its product before adding another", form.includes("linesRef.current.find((item) => !item.productId)"));
}

console.log(`\n${failures === 0 ? "All checks passed." : `${failures} check(s) failed.`}`);
process.exit(failures === 0 ? 0 : 1);
