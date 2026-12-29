#include "CMembership.h"

#include <membership.h>
#include <uuid/uuid.h>

bool cg_user_is_member(uid_t uid, gid_t gid) {
    uuid_t user, group;
    int member = 0;
    return mbr_uid_to_uuid(uid, user) == 0
        && mbr_gid_to_uuid(gid, group) == 0
        && mbr_check_membership(user, group, &member) == 0
        && member == 1;
}
