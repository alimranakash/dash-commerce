export type ProductListItem = {
  category: { id: string; name: string } | null;
  id: string;
  imageUrl: string | null;
  price: string;
  /** Units sold through orders and completed sales. */
  quantitySold: number;
  /** What those units brought in. */
  salesRevenue: string;
  slug: string;
  status: "ACTIVE" | "ARCHIVED" | "DRAFT";
  stockQuantity: number;
  title: string;
};

export type ProductListStatus = "all" | "live" | "draft" | "trash";
