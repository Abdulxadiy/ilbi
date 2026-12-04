from django.db import models


class RevokedSession(models.Model):
    """A sign-in that was ended on purpose.

    Its tokens are refused from then on. The row is only needed until the
    refresh token would have expired by itself; older rows are removed the
    next time somebody signs out.
    """

    session_id = models.CharField(max_length=64, primary_key=True)
    expires_at = models.DateTimeField(db_index=True)

    def __str__(self):
        return self.session_id
