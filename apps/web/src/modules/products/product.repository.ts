import { prisma } from "@dash/db";
import type { CreateProductInput, UpdateProductInput } from "./product.schema";
import type { ProductStatus, ProductVisibility } from "./product.types";

type ProductWriteData = {
  title: string;
  slug: string;
  price: string;
  stockQuantity: number;
  lowStockThreshold: number;
  allowPreorder?: boolean;
  freeShipping?: boolean;
  preorderReleaseAt?: Date | null;
  status: ProductStatus;
  visibility: ProductVisibility;
  description?: string | null;
  shortDescription?: string | null;
  sku?: string | null;
  barcode?: string | null;
  compareAtPrice?: string | null;
  costPrice?: string | null;
  categoryId?: string | null;
};

type ProductUpdateData = Partial<ProductWriteData>;

export async function getProductsForStore(storeId: string) {
  return prisma.product.findMany({
    where: {
      storeId
    },
    include: {
      category: true,
      images: {
        orderBy: {
          position: "asc"
        }
      }
    },
    orderBy: {
      createdAt: "desc"
    }
  });
}

export type ProductPageQuery = {
  /** The id of the last product on the previous page. */
  cursor?: string | undefined;
  /** Matched against title and SKU, case-insensitively. */
  /** Leave out the trash. Ignored when `status` names one status. */
  excludeArchived?: boolean | undefined;
  search?: string | undefined;
  status?: ProductStatus | undefined;
  storeId: string;
  take: number;
};

/**
 * A page of products, for callers that cannot hold the whole catalogue.
 *
 * The sibling of `getProductsForStore` rather than a replacement: the dashboard
 * reads a store's catalogue whole and is fine doing so, while the external AI
 * API has to walk it. Same store scoping, same includes, so both produce the
 * same shape and there is only ever one place products are read from.
 *
 * Cursor rather than offset, following `listMediaAssetsRecord`: a catalogue
 * being edited while it is walked would silently skip or repeat rows under
 * `skip`/`take`. `id` takes part in the ordering so the cursor stays stable when
 * several products share a `createdAt`.
 */
export async function getProductPageForStore(query: ProductPageQuery) {
  const search = query.search?.trim();

  return prisma.product.findMany({
    where: {
      storeId: query.storeId,
      ...(query.status
        ? { status: query.status }
        : query.excludeArchived
          ? { status: { not: "ARCHIVED" as const } }
          : {}),
      ...(search
        ? {
            OR: [
              { title: { contains: search, mode: "insensitive" as const } },
              { sku: { contains: search, mode: "insensitive" as const } }
            ]
          }
        : {})
    },
    include: {
      category: true,
      images: {
        orderBy: {
          position: "asc"
        }
      }
    },
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    take: query.take,
    ...(query.cursor ? { cursor: { id: query.cursor }, skip: 1 } : {})
  });
}

export type InventoryPageQuery = {
  cursor?: string | undefined;
  /** `low` is at or under the threshold; `out` is zero or below. */
  filter?: "all" | "low" | "out" | undefined;
  storeId: string;
  take: number;
};

/**
 * A page of the catalogue seen as stock rather than as products.
 *
 * Archived products are excluded outright: they are not for sale, so counting
 * them as "out of stock" would put permanent noise at the top of every reorder
 * list the seller asks for.
 *
 * `low` compares two columns, which Prisma cannot express in a `where` — so it
 * is a raw `stockQuantity <= lowStockThreshold` fragment. It is still an
 * ordinary parameterised query scoped by `storeId`; nothing in it comes from a
 * caller.
 */
export async function getInventoryPageForStore(query: InventoryPageQuery) {
  const filter = query.filter ?? "all";

  return prisma.product.findMany({
    where: {
      storeId: query.storeId,
      status: { not: "ARCHIVED" },
      ...(filter === "out" ? { stockQuantity: { lte: 0 } } : {}),
      ...(filter === "low"
        ? {
            stockQuantity: {
              lte: prisma.product.fields.lowStockThreshold
            }
          }
        : {})
    },
    orderBy: [{ stockQuantity: "asc" }, { id: "asc" }],
    take: query.take,
    ...(query.cursor ? { cursor: { id: query.cursor }, skip: 1 } : {}),
    select: {
      allowPreorder: true,
      freeShipping: true,
      id: true,
      lowStockThreshold: true,
      sku: true,
      stockQuantity: true,
      title: true
    }
  });
}

export async function getProductByIdForStore(storeId: string, productId: string) {
  return prisma.product.findFirst({
    where: {
      id: productId,
      storeId
    },
    include: {
      category: true,
      images: {
        orderBy: {
          position: "asc"
        }
      }
    }
  });
}

export async function isProductSlugAvailable(storeId: string, slug: string, ignoreProductId?: string) {
  const where = ignoreProductId
    ? {
        storeId,
        slug,
        id: {
          not: ignoreProductId
        }
      }
    : {
        storeId,
        slug
      };

  const product = await prisma.product.findFirst({
    where,
    select: {
      id: true
    }
  });

  return !product;
}

export async function isProductSkuAvailable(storeId: string, sku: string, ignoreProductId?: string) {
  const where = ignoreProductId
    ? {
        storeId,
        sku,
        id: {
          not: ignoreProductId
        }
      }
    : {
        storeId,
        sku
      };

  const product = await prisma.product.findFirst({
    where,
    select: {
      id: true
    }
  });

  return !product;
}

export async function createProductRecord(
  storeId: string,
  data: ProductWriteData,
  images: CreateProductInput["images"]
) {
  const productData = buildProductCreateData(storeId, data, images);

  return prisma.product.create({
    data: productData,
    include: {
      category: true,
      images: {
        orderBy: {
          position: "asc"
        }
      }
    }
  });
}

export async function updateProductRecord(
  storeId: string,
  productId: string,
  data: ProductUpdateData,
  images?: UpdateProductInput["images"]
) {
  return prisma.$transaction(async (tx) => {
    const product = await tx.product.findFirst({
      where: {
        id: productId,
        storeId
      },
      select: {
        id: true
      }
    });

    if (!product) {
      return null;
    }

    if (images) {
      await tx.productImage.deleteMany({
        where: {
          productId
        }
      });
    }

    const updateData = buildProductUpdateData(data, images);

    return tx.product.update({
      where: {
        id: productId
      },
      data: updateData,
      include: {
        category: true,
        images: {
          orderBy: {
            position: "asc"
          }
        }
      }
    });
  });
}

export async function archiveProductRecord(storeId: string, productId: string) {
  const product = await prisma.product.findFirst({
    where: {
      id: productId,
      storeId
    },
    select: {
      id: true
    }
  });

  if (!product) {
    return null;
  }

  return prisma.product.update({
    where: {
      id: productId
    },
    data: {
      status: "ARCHIVED",
      visibility: "HIDDEN"
    }
  });
}

export async function deleteProductPermanentlyRecord(storeId: string, productId: string) {
  return prisma.$transaction(async (tx) => {
    const product = await tx.product.findFirst({
      where: {
        id: productId,
        status: "ARCHIVED",
        storeId
      },
      select: {
        id: true
      }
    });

    if (!product) {
      return null;
    }

    await tx.saleItem.deleteMany({
      where: {
        productId
      }
    });

    return tx.product.delete({
      where: {
        id: productId
      }
    });
  });
}

export async function updateProductStatusRecord(
  storeId: string,
  productId: string,
  status: ProductStatus
) {
  return prisma.product.updateMany({
    where: {
      id: productId,
      storeId
    },
    data: statusData(status)
  });
}

export async function bulkUpdateProductStatusRecord(
  storeId: string,
  productIds: string[],
  status: ProductStatus
) {
  return prisma.product.updateMany({
    where: {
      id: {
        in: productIds
      },
      storeId
    },
    data: statusData(status)
  });
}

function statusData(status: ProductStatus) {
  return {
    status,
    visibility: status === "ACTIVE" ? ("PUBLIC" as const) : ("HIDDEN" as const)
  };
}

function buildProductCreateData(
  storeId: string,
  data: ProductWriteData,
  images: CreateProductInput["images"]
): Parameters<typeof prisma.product.create>[0]["data"] {
  const productData: Parameters<typeof prisma.product.create>[0]["data"] = {
    storeId,
    title: data.title,
    slug: data.slug,
    price: data.price,
    stockQuantity: data.stockQuantity,
    lowStockThreshold: data.lowStockThreshold,
    ...(data.allowPreorder === undefined ? {} : { allowPreorder: data.allowPreorder }),
    ...(data.freeShipping === undefined ? {} : { freeShipping: data.freeShipping }),
    ...(data.preorderReleaseAt === undefined ? {} : { preorderReleaseAt: data.preorderReleaseAt }),
    status: data.status,
    visibility: data.visibility,
    images: {
      create: images.map(formatImageInput)
    }
  };

  if (data.description) {
    productData.description = data.description;
  }

  if (data.shortDescription) {
    productData.shortDescription = data.shortDescription;
  }

  if (data.sku) {
    productData.sku = data.sku;
  }

  if (data.barcode) {
    productData.barcode = data.barcode;
  }

  if (data.compareAtPrice) {
    productData.compareAtPrice = data.compareAtPrice;
  }

  if (data.costPrice) {
    productData.costPrice = data.costPrice;
  }

  if (data.categoryId) {
    productData.categoryId = data.categoryId;
  }

  return productData;
}

function buildProductUpdateData(
  data: ProductUpdateData,
  images?: UpdateProductInput["images"]
): Parameters<typeof prisma.product.update>[0]["data"] {
  const productData: Parameters<typeof prisma.product.update>[0]["data"] = {};

  if (data.title !== undefined) productData.title = data.title;
  if (data.slug !== undefined) productData.slug = data.slug;
  if (data.description !== undefined) productData.description = data.description;
  if (data.shortDescription !== undefined) productData.shortDescription = data.shortDescription;
  if (data.sku !== undefined) productData.sku = data.sku;
  if (data.barcode !== undefined) productData.barcode = data.barcode;
  if (data.price !== undefined) productData.price = data.price;
  if (data.compareAtPrice !== undefined) productData.compareAtPrice = data.compareAtPrice;
  if (data.costPrice !== undefined) productData.costPrice = data.costPrice;
  if (data.stockQuantity !== undefined) productData.stockQuantity = data.stockQuantity;
  if (data.allowPreorder !== undefined) productData.allowPreorder = data.allowPreorder;
  if (data.freeShipping !== undefined) productData.freeShipping = data.freeShipping;
  if (data.preorderReleaseAt !== undefined) productData.preorderReleaseAt = data.preorderReleaseAt;
  if (data.lowStockThreshold !== undefined) {
    productData.lowStockThreshold = data.lowStockThreshold;
  }
  if (data.status !== undefined) productData.status = data.status;
  if (data.visibility !== undefined) productData.visibility = data.visibility;
  if (data.categoryId !== undefined) productData.categoryId = data.categoryId;
  if (images) {
    productData.images = {
      create: images.map(formatImageInput)
    };
  }

  return productData;
}

function formatImageInput(image: CreateProductInput["images"][number]) {
  return {
    url: image.url,
    alt: image.alt ?? null,
    position: image.position
  };
}
