from datetime import date

from fastapi import HTTPException


# Code, name, description, level, type, platforms, scope, parent, approver, status.
SAMPLE_ROLES = [
    ("ADM", "Company Admin", "Full system control: setup, users and roles", 1, "System", ["Web", "Mobile"], "All", None, "Yes", "Active"),
    ("RSH", "Regional Sales Head", "Manages the region's team, targets and high-value approvals", 2, "System", ["Web", "Mobile"], "Region", "ADM", "Yes", "Active"),
    ("ASM", "Area Sales Manager", "Monitors the team, approves orders and expenses", 3, "System", ["Web", "Mobile"], "Team", "RSH", "Yes", "Active"),
    ("SE", "Sales Executive", "Visits, order booking, collection and expense claims", 4, "System", ["Mobile"], "Self", "ASM", "No", "Active"),
    ("BO", "Back Office / Accounts", "Order processing, payments and expense verification", 3, "System", ["Web"], "All", "ADM", "Yes", "Active"),
    ("AUD", "Viewer / Auditor", "Read-only access to reports and audit logs", 3, "System", ["Web"], "All", "ADM", "No", "Active"),
    ("TSO", "Territory Sales Officer", "Visits retailers in their own territory", 4, "Custom", ["Mobile"], "Territory", "ASM", "No", "Active"),
    ("TRN", "Trainee", "Visit and lead entry only, no order booking", 5, "Custom", ["Mobile"], "Self", "ASM", "No", "Inactive"),
]

SAMPLE_FIELDS = (
    "code", "name", "description", "level", "roleType", "platforms",
    "dataScope", "parentCode", "isApprover", "status",
)


def active_users_for_role(records, role_id):
    today = date.today().isoformat()
    active_users = {
        user["id"]: user for user in records["users"]
        if user.get("status", "Active") == "Active"
        and (not user.get("dateOfLeaving") or user["dateOfLeaving"] >= today)
    }
    direct = {user_id for user_id, user in active_users.items() if role_id in user["roleIds"]}
    rights = {
        right["userId"] for right in records["rights"]
        if right["roleId"] == role_id and right["status"] == "Active"
        and (not right["endsOn"] or right["endsOn"] >= today)
    }
    return direct | (rights & active_users.keys())


def validate_role(entry, records, record_id):
    level = int(entry["level"])
    if level == 1 and entry["code"] != "ADM":
        raise HTTPException(422, "Level 1 is reserved for Company Admin.")
    if record_id and entry["reportsToRoleId"] == record_id:
        raise HTTPException(422, "Role cannot report to itself.")
    roles = {role["id"]: role for role in records["roles"]}
    parent = roles.get(entry["reportsToRoleId"])
    if parent and int(parent["level"]) >= level:
        raise HTTPException(422, "The parent role must have a higher rank (a lower level number).")
    previous = roles.get(record_id)
    if previous is None:
        return
    if previous["roleType"] == "System" and entry["roleType"] != "System":
        raise HTTPException(409, "System roles cannot be converted to custom roles.")
    if any(role["reportsToRoleId"] == record_id and int(role["level"]) <= level for role in roles.values()):
        raise HTTPException(422, "This level must rank above every role that reports to it.")
    if previous["status"] == "Active" and entry["status"] == "Inactive":
        assigned = len(active_users_for_role(records, record_id))
        if assigned:
            subject = "user is" if assigned == 1 else "users are"
            raise HTTPException(409, f"{assigned} active {subject} assigned. Move them to another role first.")


def validate_new_assignments(master, entry, records, record_id):
    previous = next((row for row in records[master] if row["id"] == record_id), {})
    if master == "users":
        added = set(entry["roleIds"]) - set(previous.get("roleIds", []))
    else:
        same_assignment = (
            entry["roleId"] == previous.get("roleId")
            and entry["userId"] == previous.get("userId")
            and (entry["status"] == previous.get("status") or entry["status"] == "Inactive")
        )
        added = set() if same_assignment else {entry["roleId"]}
    if any(role["id"] in added and role["status"] != "Active" for role in records["roles"]):
        raise HTTPException(422, "An inactive role cannot be assigned to a user.")
