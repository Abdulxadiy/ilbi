from .category_views import CategoryListCreateView, CategoryDetailView, CategoryArchiveView
from .product_views import (
    ProductListCreateView,
    ProductDetailView,
    ProductArchiveView,
    ProductUnarchiveView,
    ProductVariantListView,
    ProductVariantCreateView,
    ProductVariantDetailView,
    ProductVariantArchiveView,
    ProductVariantUnarchiveView,
    ProductImageUploadView,
    ProductImageDeleteView,
)

__all__ = [
    "CategoryListCreateView",
    "CategoryDetailView",
    "CategoryArchiveView",
    "ProductListCreateView",
    "ProductDetailView",
    "ProductArchiveView",
    "ProductUnarchiveView",
    "ProductVariantListView",
    "ProductVariantCreateView",
    "ProductVariantDetailView",
    "ProductVariantArchiveView",
    "ProductVariantUnarchiveView",
    "ProductImageUploadView",
    "ProductImageDeleteView",
]
