#ifndef CMEMBERSHIP_H
#define CMEMBERSHIP_H

#include <stdbool.h>
#include <sys/types.h>

/// Is this user in this group, directly or through another group? An error
/// counts as no. In C because Swift can't see <membership.h>.
bool cg_user_is_member(uid_t uid, gid_t gid);

#endif
