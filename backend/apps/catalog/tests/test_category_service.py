import pytest

from apps.catalog.services import CategoryService, CategoryServiceError
from tests.factories import CategoryFactory, TenantFactory

pytestmark = pytest.mark.django_db


class TestCategoryCreate:
    def test_two_categories_may_share_a_name_across_shops(self):
        # Categories carry no code of their own any more (v2.1.19): nothing ties two shops' rows.
        a = CategoryService.create(tenant=TenantFactory(), name="Ichimliklar")
        b = CategoryService.create(tenant=TenantFactory(), name="Ichimliklar")
        assert a.pk != b.pk and not hasattr(a, "kod")

    def test_subcategory_creation_succeeds(self, tenant):
        top = CategoryService.create(tenant=tenant, name="Ichimliklar")
        sub = CategoryService.create(tenant=tenant, name="Gazli", parent=top)
        assert sub.parent_id == top.id

    def test_third_level_is_rejected(self, tenant):
        top = CategoryService.create(tenant=tenant, name="Ichimliklar")
        sub = CategoryService.create(tenant=tenant, name="Gazli", parent=top)
        with pytest.raises(CategoryServiceError):
            CategoryService.create(tenant=tenant, name="Kola", parent=sub)

    def test_parent_from_a_different_tenant_is_rejected(self, tenant):
        other_tenants_category = CategoryFactory()
        with pytest.raises(CategoryServiceError):
            CategoryService.create(tenant=tenant, name="X", parent=other_tenants_category)

    def test_category_currency_defaults_to_uzs(self, tenant):
        cat = CategoryService.create(tenant=tenant, name="Oziq-ovqat")
        assert cat.currency == "UZS"

    def test_category_currency_usd_creation(self, tenant):
        cat = CategoryService.create(tenant=tenant, name="Elektronika", currency="USD")
        assert cat.currency == "USD"

    def test_subcategory_inherits_parent_currency(self, tenant):
        parent_usd = CategoryService.create(tenant=tenant, name="Texnika", currency="USD")
        sub = CategoryService.create(tenant=tenant, name="Telefonlar", parent=parent_usd)
        assert sub.currency == "USD"

    def test_invalid_currency_is_rejected(self, tenant):
        with pytest.raises(CategoryServiceError, match="currency must be 'UZS' or 'USD'"):
            CategoryService.create(tenant=tenant, name="X", currency="EUR")


class TestCategoryUpdate:
    def test_owner_can_rename_a_category(self, tenant):
        category = CategoryFactory(tenant=tenant)
        updated = CategoryService.update(category, name="Yangi nom")
        assert updated.name == "Yangi nom"


class TestCategoryArchive:
    def test_archive_sets_is_active_false(self, tenant):
        category = CategoryFactory(tenant=tenant, is_active=True)
        archived = CategoryService.archive(category)
        assert archived.is_active is False
