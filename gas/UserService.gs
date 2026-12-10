/**
 * UserService.gs — user, role and permission administration.
 *
 * Safety rules that the UI cannot bypass:
 *  - Only a Super Administrator may create, edit or deactivate an account.
 *  - The last active Super Administrator can never be demoted or deactivated.
 *  - Email is the immutable identity key; an account is deactivated, not erased,
 *    so historical audit and registration attribution stays intact.
 */

function listUsers_(session) {
  Perm.assertCapability(session, 'user.manage');
  var users = readTable_('users', { noCache: true }).map(function (user) {
    return {
      userID: user.UserID,
      fullName: user.FullName,
      email: user.Email,
      role: user.Role,
      faculty: user.Faculty || '',
      phone: user.Phone || '',
      status: String(user.Status || 'ACTIVE').toUpperCase(),
      lastLogin: user.LastLogin || '',
      createdAt: user.CreatedAt || '',
      isSelf: String(user.UserID) === String(session.userID)
    };
  });
  users.sort(function (a, b) {
    if (a.status !== b.status) return a.status === 'ACTIVE' ? -1 : 1;
    return String(a.fullName).localeCompare(String(b.fullName));
  });

  var assignments = readTable_('eventAssignments').filter(function (row) {
    return String(row.Status || 'ACTIVE').toUpperCase() === 'ACTIVE';
  });
  var events = mapById_(readTable_('events'), 'EventID');
  var translations = translationsIndex_(loadEventContext_());

  return {
    users: users,
    roles: listRoles_(session),
    assignments: assignments.map(function (row) {
      var event = events[String(row.EventID)];
      return {
        assignmentID: row.AssignmentID,
        userID: row.UserID,
        eventID: row.EventID,
        eventTitle: event ? pickTranslation_(translations, event.EventID, 'en', 'my').title : '',
        assignedAt: row.AssignedAt
      };
    })
  };
}

function saveUser_(session, payload) {
  Perm.assertCapability(session, 'user.manage');
  if (session.role !== 'SUPER_ADMIN') {
    throw new AppError_('Only a Super Administrator may manage accounts.', 'FORBIDDEN');
  }
  var input = payload || {};
  var userID = String(input.userID || '');
  var email = assertEmail_(input.email, 'Email address');
  var role = assertEnum_(input.role || 'VIEWER', CONFIG.ROLES, 'Role');
  var status = assertEnum_(input.status || 'ACTIVE', ['ACTIVE', 'INACTIVE'], 'Status');
  var existing = userID ? getRecord_('users', userID) : null;
  if (userID && !existing) throw new AppError_('User not found.', 'NOT_FOUND');

  if (!isStaffDomain_(email) && !externalStaffSignInEnabled_()) {
    throw new AppError_(
      'Accounts outside @' + CONFIG.STAFF_DOMAIN + ' need email-code sign-in. Enable EXTERNAL_STAFF_SIGNIN in Script Properties first.',
      'VALIDATION',
      { field: 'email' }
    );
  }

  var clash = findRecord_('users', 'Email', email);
  if (clash && (!existing || String(clash.UserID) !== String(existing.UserID))) {
    throw new AppError_('Another account already uses that email address.', 'DUPLICATE');
  }

  var activeSupers = readTable_('users', { noCache: true }).filter(function (user) {
    return String(user.Role) === 'SUPER_ADMIN' && String(user.Status || '').toUpperCase() === 'ACTIVE';
  });
  var targetIsSuper = existing && String(existing.Role) === 'SUPER_ADMIN';
  var demoting = targetIsSuper && (role !== 'SUPER_ADMIN' || status !== 'ACTIVE');
  if (demoting && activeSupers.length <= 1) {
    throw new AppError_(
      'This is the last active Super Administrator. Appoint another Super Administrator before changing this account.',
      'LAST_SUPER_ADMIN'
    );
  }
  if (existing && String(existing.UserID) === String(session.userID) && status !== 'ACTIVE') {
    throw new AppError_('You cannot deactivate your own account.', 'FORBIDDEN');
  }

  var record = {
    FullName: assertText_(input.fullName, 'Full name', 160, true),
    Email: email,
    Role: role,
    Faculty: assertText_(input.faculty, 'Faculty or unit', 60, false).toUpperCase(),
    Phone: assertPhone_(input.phone, 'Telephone number', false),
    Status: status,
    AuthMethod: isStaffDomain_(email) ? 'GOOGLE' : 'EMAIL_CODE',
    UpdatedAt: nowIso_()
  };

  if (existing) {
    updateRecord_('users', existing.UserID, record);
    audit_(session, 'USER_UPDATE', 'USER', existing.UserID, { role: existing.Role, status: existing.Status }, { role: role, status: status });
    return { userID: existing.UserID, updated: true };
  }

  record.UserID = newId_('USR');
  record.LastLogin = '';
  record.CreatedBy = session.userID;
  record.CreatedAt = nowIso_();
  insertRecord_('users', record);
  audit_(session, 'USER_CREATE', 'USER', record.UserID, null, { role: role, status: status });
  bumpRevision_(session.userID);
  return { userID: record.UserID, created: true };
}

function setUserStatus_(session, payload) {
  Perm.assertCapability(session, 'user.manage');
  if (session.role !== 'SUPER_ADMIN') throw new AppError_('Only a Super Administrator may change account status.', 'FORBIDDEN');
  var userID = String((payload && payload.userID) || '');
  var status = assertEnum_((payload && payload.status) || 'ACTIVE', ['ACTIVE', 'INACTIVE'], 'Status');
  var user = getRecord_('users', userID);
  if (!user) throw new AppError_('User not found.', 'NOT_FOUND');
  if (String(user.UserID) === String(session.userID) && status === 'INACTIVE') {
    throw new AppError_('You cannot deactivate your own account.', 'FORBIDDEN');
  }
  if (String(user.Role) === 'SUPER_ADMIN' && status === 'INACTIVE') {
    var activeSupers = readTable_('users', { noCache: true }).filter(function (row) {
      return String(row.Role) === 'SUPER_ADMIN' && String(row.Status || '').toUpperCase() === 'ACTIVE';
    });
    if (activeSupers.length <= 1) {
      throw new AppError_('This is the last active Super Administrator and cannot be deactivated.', 'LAST_SUPER_ADMIN');
    }
  }
  updateRecord_('users', userID, { Status: status, UpdatedAt: nowIso_() });
  audit_(session, 'USER_STATUS', 'USER', userID, { status: user.Status }, { status: status });
  return { userID: userID, status: status };
}

function listRoles_(session) {
  if (!Perm.has(session, 'role.manage') && !Perm.has(session, 'user.manage')) {
    throw new AppError_('Your role cannot view role definitions.', 'FORBIDDEN');
  }
  var roles = readTable_('roles').sort(function (a, b) {
    return CONFIG.ROLES.indexOf(String(a.RoleKey)) - CONFIG.ROLES.indexOf(String(b.RoleKey));
  });
  var links = readTable_('rolePermissions');
  return roles.map(function (role) {
    return {
      roleKey: role.RoleKey,
      nameEN: role.NameEN,
      nameMY: role.NameMY,
      isSystem: isTrue_(role.IsSystem),
      status: role.Status || 'ACTIVE',
      permissions: links.filter(function (link) { return String(link.RoleKey) === String(role.RoleKey); })
        .map(function (link) { return link.PermissionKey; })
    };
  });
}

function saveRolePermissions_(session, payload) {
  Perm.assertCapability(session, 'role.manage');
  if (session.role !== 'SUPER_ADMIN') throw new AppError_('Only a Super Administrator may edit role permissions.', 'FORBIDDEN');
  var roleKey = assertEnum_((payload && payload.roleKey) || '', CONFIG.ROLES, 'Role');
  var requested = assertStringList_((payload && payload.permissions) || [], 'Permissions', 100);
  var known = CONFIG.PERMISSIONS.map(function (permission) { return permission.key; });
  var invalid = requested.filter(function (permission) { return known.indexOf(permission) === -1; });
  if (invalid.length) throw new AppError_('Unknown permissions: ' + invalid.join(', '), 'VALIDATION');

  if (roleKey === 'SUPER_ADMIN') {
    // Removing settings.manage from the last super administrator would lock the
    // installation out of its own configuration screen.
    if (requested.indexOf('settings.manage') === -1 || requested.indexOf('user.manage') === -1) {
      throw new AppError_('The Super Administrator role must keep settings and user management.', 'FORBIDDEN');
    }
  }

  var existing = readTable_('rolePermissions').filter(function (link) {
    return String(link.RoleKey) === roleKey;
  });
  existing.forEach(function (link) { deleteRecord_('rolePermissions', link.RolePermissionID); });
  requested.forEach(function (permission) {
    insertRecord_('rolePermissions', {
      RolePermissionID: newId_('RP'),
      RoleKey: roleKey,
      PermissionKey: permission
    });
  });
  audit_(session, 'ROLE_PERMISSIONS', 'ROLE', roleKey, null, { permissions: requested });
  __SESSION_CACHE = null;
  bumpRevision_(session.userID);
  return { roleKey: roleKey, permissions: requested };
}

function listPermissionCatalog_() {
  return CONFIG.PERMISSIONS.map(function (permission) {
    return { key: permission.key, category: permission.category, nameEN: permission.en, nameMY: permission.my };
  });
}

function updateOwnProfile_(session, payload) {
  var input = payload || {};
  var user = getRecord_('users', session.userID);
  if (!user) throw new AppError_('User not found.', 'NOT_FOUND');
  var patch = {
    FullName: assertText_(input.fullName !== undefined ? input.fullName : user.FullName, 'Full name', 160, true),
    Phone: assertPhone_(input.phone !== undefined ? input.phone : user.Phone, 'Telephone number', false),
    UpdatedAt: nowIso_()
  };
  updateRecord_('users', user.UserID, patch);
  audit_(session, 'PROFILE_UPDATE', 'USER', user.UserID, null, null);
  __SESSION_CACHE = null;
  return { updated: true };
}
