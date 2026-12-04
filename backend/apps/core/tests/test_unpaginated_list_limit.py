"""A list request without ?page= may answer with a plain array only while the list is small."""
from datetime import timedelta
from decimal import Decimal

import pytest
from django.db import connection
from django.test.utils import CaptureQueriesContext
from django.utils import timezone
from rest_framework.test import APIClient

from apps.cashbox.models import CashExpense, CashIncome, DailyCashReport
from apps.inventory.models import Stock, StockBatch, StockMovement, TenantTransfer
from apps.sales.models import Notification, Sale
from apps.tenants.models import SellerProfile
from tests.factories import (
    CategoryFactory, CounterpartyFactory, DebtPaymentFactory, EmployeeFactory, OwnerFactory, ProductFactory,
    ProductVariantFactory, SaleFactory, SaleItemFactory, TenantFactory,
)

pytestmark = pytest.mark.django_db


@pytest.fixture
def api(owner, tenant):
    client = APIClient()
    client.force_authenticate(owner)
    client.credentials(HTTP_X_TENANT_ID=str(tenant.pk))
    return client


def categories(tenant, owner):
    for _ in range(3):
        CategoryFactory(tenant=tenant)
    return '/api/v1/catalog/categories/'


def products(tenant, owner):
    category = CategoryFactory(tenant=tenant)
    for _ in range(3):
        ProductVariantFactory(tenant=tenant, product=ProductFactory(tenant=tenant, category=category))
    return '/api/v1/catalog/products/'


def variants(tenant, owner):
    products(tenant, owner)
    return '/api/v1/catalog/variants/'


def stock(tenant, owner):
    for _ in range(3):
        Stock.objects.create(tenant=tenant, product_variant=ProductVariantFactory(tenant=tenant), quantity=1)
    return '/api/v1/inventory/stock/'


def movements(tenant, owner):
    variant = ProductVariantFactory(tenant=tenant)
    for _ in range(3):
        StockMovement.objects.create(
            tenant=tenant, product_variant=variant, created_by=owner, type='kirim', direction='in', quantity=1,
        )
    return '/api/v1/inventory/movements/'


def batches(tenant, owner):
    variant = ProductVariantFactory(tenant=tenant)
    for index in range(3):
        StockBatch.objects.create(tenant=tenant, product_variant=variant, quantity=1, batch_code=f'B-{index}')
    return '/api/v1/inventory/batches/'


def transfers(tenant, owner):
    profile = SellerProfile.objects.create(
        owner=owner, legal_form='ytt', official_name='Test YTT', tax_identifier='123456789',
        status=SellerProfile.STATUS_APPROVED, expires_at=timezone.now() + timedelta(days=30),
    )
    other = TenantFactory(owner=owner, seller_profile=profile)
    EmployeeFactory(user=owner, tenant=other, is_owner=True)
    # Two sent by this shop and one waiting to be received by it.
    for index, (source, destination) in enumerate(((tenant, other), (tenant, other), (other, tenant))):
        TenantTransfer.objects.create(
            source_tenant=source, destination_tenant=destination, seller_profile=profile, created_by=owner,
            request_fingerprint=f'{index:064d}', status=TenantTransfer.STATUS_PENDING,
        )
    return '/api/v1/inventory/transfers/'


def expenses(tenant, owner):
    for _ in range(3):
        CashExpense.objects.create(tenant=tenant, amount=Decimal('1000'), category='Ijara', recorded_by=owner)
    return '/api/v1/cashbox/expenses/'


def income(tenant, owner):
    for _ in range(3):
        CashIncome.objects.create(tenant=tenant, amount=Decimal('1000'), source='Boshqa', recorded_by=owner)
    return '/api/v1/cashbox/income/'


def reports(tenant, owner):
    for _ in range(3):
        DailyCashReport.objects.create(tenant=tenant, closed_by=owner)
    return '/api/v1/cashbox/reports/'


def sales(tenant, owner):
    for _ in range(3):
        SaleItemFactory(sale=SaleFactory(tenant=tenant, sold_by=owner), product_variant=ProductVariantFactory(tenant=tenant))
    return '/api/v1/sales/'


def notifications(tenant, owner):
    for index in range(3):
        Notification.objects.create(
            tenant=tenant, recipient=owner, type=Notification.TYPE_DAILY_Z_REPORT, title=f'Hisobot {index}', message='-',
        )
    return '/api/v1/sales/notifications/'


def b2b_inbox(tenant, owner):
    seller = TenantFactory()
    for _ in range(3):
        SaleFactory(tenant=seller, b2b_target_tenant=tenant, status=Sale.STATUS_B2B_PENDING)
    return '/api/v1/sales/b2b/inbox/'


def b2b_outgoing(tenant, owner):
    buyer = TenantFactory()
    for _ in range(3):
        SaleFactory(tenant=tenant, sold_by=owner, b2b_target_tenant=buyer, status=Sale.STATUS_B2B_PENDING)
    return '/api/v1/sales/b2b/outgoing/'


def counterparties(tenant, owner):
    for _ in range(3):
        CounterpartyFactory(tenant=tenant)
    return '/api/v1/sales/counterparties/'


def debt_payments(tenant, owner):
    customer = CounterpartyFactory(tenant=tenant)
    for _ in range(3):
        DebtPaymentFactory(counterparty=customer, recorded_by=owner)
    return f'/api/v1/sales/counterparties/{customer.pk}/payments/'


def customer_sales(tenant, owner):
    customer = CounterpartyFactory(tenant=tenant)
    for _ in range(3):
        SaleFactory(tenant=tenant, sold_by=owner, counterparty=customer)
    return f'/api/v1/sales/counterparties/{customer.pk}/sales/'


LISTS = [
    categories, products, variants, stock, movements, batches, transfers, expenses, income, reports, sales, notifications,
    b2b_inbox, b2b_outgoing, counterparties, debt_payments, customer_sales,
]


def plain_rows(response):
    return response.data['sales'] if isinstance(response.data, dict) else response.data


@pytest.mark.parametrize('build', LISTS, ids=lambda build: build.__name__)
def test_small_list_keeps_its_plain_array_and_a_large_one_must_be_paged(build, api, tenant, owner, settings):
    endpoint = build(tenant, owner)

    settings.UNPAGINATED_LIST_MAX_ROWS = 3
    whole = api.get(endpoint)
    assert whole.status_code == 200, whole.data
    assert len(plain_rows(whole)) == 3

    settings.UNPAGINATED_LIST_MAX_ROWS = 2
    refused = api.get(endpoint)
    assert refused.status_code == 400
    assert refused.data['error']['code'] == 'pagination_required'
    assert 'page' in refused.data['error']['message']

    paged = api.get(endpoint, {'page': 1, 'page_size': 2})
    assert paged.status_code == 200, paged.data
    assert paged.data['count'] == 3
    assert len(paged.data['results']) == 2
    last = api.get(endpoint, {'page': 2, 'page_size': 2})
    assert len(last.data['results']) == 1
    assert not {row['id'] for row in paged.data['results']} & {row['id'] for row in last.data['results']}


def test_refusing_a_large_list_reads_only_the_limit_from_the_database(api, tenant, owner, settings):
    endpoint = sales(tenant, owner)
    for _ in range(9):
        SaleFactory(tenant=tenant, sold_by=owner)
    settings.UNPAGINATED_LIST_MAX_ROWS = 4
    with CaptureQueriesContext(connection) as captured:
        assert api.get(endpoint).status_code == 400
    listing = [query['sql'] for query in captured if 'FROM "sales_sale"' in query['sql'] and 'LIMIT' in query['sql']]
    assert len(listing) == 1 and listing[0].rstrip().endswith('LIMIT 5')


def test_bounded_lookups_still_answer_with_an_array(api, tenant, owner, settings):
    variants(tenant, owner)
    extra = ProductVariantFactory(tenant=tenant, barcode='4780000000017')
    settings.UNPAGINATED_LIST_MAX_ROWS = 2
    # The till refreshes its basket by ids and resolves scanned codes: both stay under the limit.
    by_ids = api.get('/api/v1/catalog/variants/', {'ids': str(extra.pk)})
    assert by_ids.status_code == 200 and [row['id'] for row in by_ids.data] == [extra.pk]
    by_code = api.get('/api/v1/catalog/variants/', {'barcodes': '4780000000017'})
    assert by_code.status_code == 200 and [row['id'] for row in by_code.data] == [extra.pk]
    assert api.get('/api/v1/catalog/variants/').status_code == 400


def test_default_limit_matches_the_largest_bounded_lookup(settings):
    # ?ids= and ?barcodes= accept up to 1000 values; the limit must never refuse such a lookup.
    assert settings.UNPAGINATED_LIST_MAX_ROWS == 1000


def test_paged_transfers_report_how_many_wait_for_this_shop(api, tenant, owner):
    endpoint = transfers(tenant, owner)
    page = api.get(endpoint, {'page': 1, 'page_size': 1, 'status': 'delivered'})
    assert page.status_code == 200
    assert page.data['count'] == 0
    # The badge counts every transfer this shop still has to receive, whatever page or filter is open.
    assert page.data['summary'] == {'pending_incoming_count': 1}


def test_paged_batches_search_on_the_server_and_report_shop_wide_expiry_figures(api, tenant, owner):
    today = timezone.localdate()
    milk = ProductVariantFactory(tenant=tenant, name='Yog‘siz 1L')
    other = ProductVariantFactory(tenant=tenant, name='Standart')
    StockBatch.objects.create(tenant=tenant, product_variant=milk, quantity=2, expires_on=today - timedelta(days=1))
    StockBatch.objects.create(tenant=tenant, product_variant=milk, quantity=2, expires_on=today + timedelta(days=10))
    StockBatch.objects.create(tenant=tenant, product_variant=other, quantity=2, expires_on=today + timedelta(days=90))
    StockBatch.objects.create(tenant=tenant, product_variant=other, quantity=0, expires_on=today - timedelta(days=5))
    StockBatch.objects.create(tenant=TenantFactory(), product_variant=ProductVariantFactory(), quantity=2,
                              expires_on=today - timedelta(days=1))

    page = api.get('/api/v1/inventory/batches/', {'page': 1, 'page_size': 1, 'status': 'valid'})
    assert page.status_code == 200
    assert page.data['count'] == 1 and len(page.data['results']) == 1
    # Sold-out batches and other shops are not counted; the open filter does not change the figures.
    assert page.data['summary'] == {'expired_count': 1, 'soon_count': 1}

    # The page used to search the variant name in the browser; the server must find it too.
    found = api.get('/api/v1/inventory/batches/', {'page': 1, 'search': 'yog‘siz'})
    assert found.data['count'] == 2
    assert {row['variant_name'] for row in found.data['results']} == {'Yog‘siz 1L'}
