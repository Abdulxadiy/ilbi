import pytest
from django.db import transaction

from apps.desktop_sync.revisions import revision_for
from tests.factories import CategoryFactory, TenantFactory

# Real transactions: the revision moves once per committed transaction.
pytestmark = pytest.mark.django_db(transaction=True)


def test_revision_moves_once_per_transaction(tenant):
    before = revision_for(tenant.pk)
    with transaction.atomic():
        CategoryFactory.create_batch(3, tenant=tenant)
    assert revision_for(tenant.pk) == before + 1
    CategoryFactory(tenant=tenant)
    CategoryFactory(tenant=tenant)
    assert revision_for(tenant.pk) == before + 3


def test_a_step_rolled_back_with_its_savepoint_is_taken_again(tenant):
    other = TenantFactory()
    before, other_before = revision_for(tenant.pk), revision_for(other.pk)
    with transaction.atomic():
        CategoryFactory(tenant=tenant)
        try:
            with transaction.atomic():
                CategoryFactory(tenant=other)
                CategoryFactory(tenant=tenant)
                raise RuntimeError
        except RuntimeError:
            pass
        assert revision_for(other.pk) == other_before
        CategoryFactory(tenant=other)
    assert revision_for(other.pk) == other_before + 1
    assert revision_for(tenant.pk) == before + 1
