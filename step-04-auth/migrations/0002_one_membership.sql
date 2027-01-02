-- A person is in a company once, with one role. Without this rule, a second row could give
-- them a second role. Better Auth checks it too, and now the database itself refuses it.
create unique index "member_organizationId_userId_uidx" on "member" ("organizationId", "userId");
