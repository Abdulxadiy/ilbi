from django.urls import path
from .views.import_views import CatalogImportTemplateView, CatalogImportPreviewView, CatalogImportCommitView
from .views.bundle_views import BundleDetailView, BundleListCreateView
from .views.currency_conversion_views import CategoryCurrencyConversionView
from .views.card_views import ScaleExportView, ScaleView, VariantCardView
from .views.label_views import GenerateVariantBarcodeView, NewShopBarcodeView
from .views.price_views import PriceHistoryExportView, PriceHistoryView, PriceRevalueView, PriceTableView

from .views import (
    CategoryArchiveView,
    CategoryDetailView,
    CategoryListCreateView,
    ProductArchiveView,
    ProductDetailView,
    ProductImageDeleteView,
    ProductImageUploadView,
    ProductListCreateView,
    ProductUnarchiveView,
    ProductVariantArchiveView,
    ProductVariantCreateView,
    ProductVariantDetailView,
    ProductVariantListView,
    ProductVariantUnarchiveView,
)

urlpatterns = [
    path("import/template/", CatalogImportTemplateView.as_view(), name="catalog-import-template"),
    path("import/preview/", CatalogImportPreviewView.as_view(), name="catalog-import-preview"),
    path("import/<int:job_id>/commit/", CatalogImportCommitView.as_view(), name="catalog-import-commit"),
    path("variants/<int:pk>/barcode/", GenerateVariantBarcodeView.as_view(), name="variant-generate-barcode"),
    path("barcodes/new/", NewShopBarcodeView.as_view(), name="catalog-new-barcode"),
    path("cards/scale/", ScaleView.as_view(), name="catalog-scale"),
    path("cards/scale/export/", ScaleExportView.as_view(), name="catalog-scale-export"),
    path("cards/<int:pk>/", VariantCardView.as_view(), name="catalog-variant-card"),
    path("bundles/", BundleListCreateView.as_view(), name="catalog-bundle-list-create"),
    path("bundles/<int:pk>/", BundleDetailView.as_view(), name="catalog-bundle-detail"),
    path("prices/", PriceTableView.as_view(), name="catalog-price-table"),
    path("prices/revalue/", PriceRevalueView.as_view(), name="catalog-price-revalue"),
    path("prices/history/", PriceHistoryView.as_view(), name="catalog-price-history"),
    path("prices/history/export/", PriceHistoryExportView.as_view(), name="catalog-price-history-export"),
    path("categories/", CategoryListCreateView.as_view(), name="category-list-create"),
    path("categories/<int:pk>/", CategoryDetailView.as_view(), name="category-detail"),
    path("categories/<int:pk>/archive/", CategoryArchiveView.as_view(), name="category-archive"),
    path("currency-conversion/<int:pk>/", CategoryCurrencyConversionView.as_view(), name="category-currency-conversion"),

    path("products/", ProductListCreateView.as_view(), name="product-list-create"),
    path("products/<int:pk>/", ProductDetailView.as_view(), name="product-detail"),
    path("products/<int:pk>/archive/", ProductArchiveView.as_view(), name="product-archive"),
    path("products/<int:pk>/unarchive/", ProductUnarchiveView.as_view(), name="product-unarchive"),
    path("products/<int:pk>/images/", ProductImageUploadView.as_view(), name="product-image-upload"),
    path("products/<int:pk>/images/<int:image_id>/", ProductImageDeleteView.as_view(), name="product-image-delete"),
    path("products/<int:product_id>/variants/", ProductVariantCreateView.as_view(), name="product-variant-create"),

    path("variants/", ProductVariantListView.as_view(), name="product-variant-list"),
    path("variants/<int:pk>/", ProductVariantDetailView.as_view(), name="product-variant-detail"),
    path("variants/<int:pk>/archive/", ProductVariantArchiveView.as_view(), name="product-variant-archive"),
    path("variants/<int:pk>/unarchive/", ProductVariantUnarchiveView.as_view(), name="product-variant-unarchive"),
]
