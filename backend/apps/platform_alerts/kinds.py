"""The kinds of platform messages an administrator can switch on or off."""

ERRORS = "errors"
HEALTH = "health"
RELEASES = "releases"
SECURITY = "security"
REVIEWS = "reviews"
DAILY_SUMMARY = "daily_summary"

KINDS = {
    ERRORS: "Server xatoliklari",
    HEALTH: "Platforma holati",
    RELEASES: "Yangi versiya",
    SECURITY: "Xavfsizlik",
    REVIEWS: "Sotuvchi profillari",
    DAILY_SUMMARY: "Kunlik platforma hisoboti",
}
