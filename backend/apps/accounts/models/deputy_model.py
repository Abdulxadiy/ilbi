from django.db import models
from django.utils import timezone


class DeputyTerm(models.Model):
    """One period in which a shop employee was the owner's deputy (o‘rinbosar).

    A deputy may do everything the owner may do in that shop, and everything
    they do is shown as "<owner> nomidan <deputy>". The open term (``ended_at``
    empty) is what makes somebody a deputy now; closed terms keep old records
    readable after the appointment ends.

    Kept apart from Employee on purpose: Employee's column list is part of the
    desktop replica's schema signature, which installed desktop apps compare.
    """

    tenant = models.ForeignKey("tenants.Tenant", on_delete=models.CASCADE, related_name="deputy_terms")
    employee = models.ForeignKey("accounts.Employee", on_delete=models.CASCADE, related_name="deputy_terms")
    user = models.ForeignKey("accounts.User", on_delete=models.CASCADE, related_name="deputy_terms")
    # The owner in whose name the deputy acts, and that name as it was written then.
    owner = models.ForeignKey(
        "accounts.User", on_delete=models.SET_NULL, null=True, blank=True, related_name="+"
    )
    owner_name = models.CharField(max_length=150)
    started_at = models.DateTimeField(default=timezone.now)
    started_by = models.ForeignKey(
        "accounts.User", on_delete=models.SET_NULL, null=True, blank=True, related_name="+"
    )
    ended_at = models.DateTimeField(null=True, blank=True)
    ended_by = models.ForeignKey(
        "accounts.User", on_delete=models.SET_NULL, null=True, blank=True, related_name="+"
    )
    end_reason = models.CharField(max_length=200, blank=True)

    class Meta:
        ordering = ["-started_at", "-id"]
        constraints = [
            models.UniqueConstraint(
                fields=["employee"],
                condition=models.Q(ended_at__isnull=True),
                name="one_open_deputy_term_per_employee",
            ),
        ]
        indexes = [models.Index(fields=["tenant", "user"], name="deputy_term_tenant_user")]

    def __str__(self):
        return f"{self.owner_name} nomidan {self.user_id} ({self.tenant_id})"
