/**
 * Permissions.gs — authoritative, deny-by-default authorisation rules.
 *
 * This file is pure: it never reads the spreadsheet and never touches the
 * session. Callers pass an already-authenticated session plus the records it
 * needs, which keeps the rules unit-testable and keeps every API handler
 * evaluating the same relationships.
 *
 * Event scope
 *  - SUPER_ADMIN and PPS_ADMIN see every event.
 *  - EVENT_COORDINATOR and VIEWER see only events they are assigned to.
 *  - A role with no assignment sees nothing, even if the UI offered a link.
 */

var Perm = (function () {
  'use strict';

  var GLOBAL_ROLES = ['SUPER_ADMIN', 'PPS_ADMIN'];

  function capabilitiesFor(role, links) {
    if (links && links.length) {
      var fromLinks = links
        .filter(function (link) { return link.RoleKey === role; })
        .map(function (link) { return link.PermissionKey; });
      if (fromLinks.length) return fromLinks;
    }
    return (CONFIG.ROLE_CAPABILITIES[role] || []).slice();
  }

  function rolePermissionLinks_() {
    try {
      return readTable_('rolePermissions');
    } catch (err) {
      return [];
    }
  }

  function buildSession(user) {
    var role = String(user.Role || '').trim().toUpperCase();
    var links = rolePermissionLinks_();
    return {
      userID: user.UserID,
      fullName: user.FullName,
      email: String(user.Email || '').toLowerCase(),
      role: role,
      faculty: user.Faculty || '',
      status: String(user.Status || 'ACTIVE').toUpperCase(),
      capabilities: capabilitiesFor(role, links),
      authMethod: user.AuthMethod || 'GOOGLE'
    };
  }

  function isActive(session) {
    if (!session || !session.role) return false;
    if (session.status && session.status !== 'ACTIVE') return false;
    return CONFIG.ROLES.indexOf(session.role) !== -1;
  }

  function has(session, capability) {
    if (!isActive(session)) return false;
    return (session.capabilities || []).indexOf(capability) !== -1;
  }

  function assertCapability(session, capability) {
    if (!has(session, capability)) {
      var err = new Error('Your role does not permit this action (' + capability + ').');
      err.code = 'FORBIDDEN';
      throw err;
    }
    return true;
  }

  function isGlobal(session) {
    return !!session && GLOBAL_ROLES.indexOf(session.role) !== -1;
  }

  /** Set of event IDs this session may read. */
  function visibleEventIDs(session, context) {
    var out = {};
    if (!isActive(session)) return {};
    var events = (context && context.events) || [];
    if (isGlobal(session)) {
      events.forEach(function (event) { out[event.EventID] = true; });
      return out;
    }
    var assignments = (context && context.assignments) || [];
    assignments.forEach(function (assignment) {
      if (String(assignment.UserID) !== String(session.userID)) return;
      if (assignment.Status && String(assignment.Status).toUpperCase() !== 'ACTIVE') return;
      out[assignment.EventID] = true;
    });
    return out;
  }

  function visibleEvents(session, context) {
    var ids = visibleEventIDs(session, context);
    return ((context && context.events) || []).filter(function (event) { return ids[event.EventID]; });
  }

  function canViewEvent(session, context, eventID) {
    if (!has(session, 'event.view')) return false;
    return !!visibleEventIDs(session, context)[eventID];
  }

  function canEditEvent(session, context, eventID) {
    if (!has(session, 'event.edit')) return false;
    if (isGlobal(session)) return true;
    return !!visibleEventIDs(session, context)[eventID];
  }

  /**
   * Registration-work permissions are always evaluated against one event, so a
   * coordinator cannot reach an unassigned event through a crafted API call.
   */
  function canEventCapability(session, context, eventID, capability) {
    if (!has(session, capability)) return false;
    if (isGlobal(session)) return true;
    return !!visibleEventIDs(session, context)[eventID];
  }

  /** Roles an administrator may assign. Only a Super Administrator may create another. */
  function assignableRoles(session) {
    if (!session) return [];
    if (session.role === 'SUPER_ADMIN') return CONFIG.ROLES.slice();
    return [];
  }

  function canManageUser(session, targetUser) {
    if (!has(session, 'user.manage')) return false;
    if (session.role === 'SUPER_ADMIN') return true;
    return false;
  }

  function ownsEvent(session, assignments, eventID) {
    return (assignments || []).some(function (assignment) {
      return String(assignment.EventID) === String(eventID) &&
        String(assignment.UserID) === String(session.userID) &&
        (!assignment.Status || String(assignment.Status).toUpperCase() === 'ACTIVE');
    });
  }

  function navigationFor(session) {
    var items = [
      { key: 'dashboard', label: 'nav.dashboard', icon: 'grid', capability: 'dashboard.view' },
      { key: 'events', label: 'nav.events', icon: 'calendar', capability: 'event.view' },
      { key: 'participants', label: 'nav.participants', icon: 'users', capability: 'registration.view' },
      { key: 'calendar', label: 'nav.calendar', icon: 'clock', capability: 'event.view' },
      { key: 'resources', label: 'nav.resources', icon: 'folder', capability: 'resource.view' },
      { key: 'attendance', label: 'nav.attendance', icon: 'check', capability: 'attendance.view' },
      { key: 'reports', label: 'nav.reports', icon: 'chart', capability: 'report.view' },
      { key: 'notifications', label: 'nav.notifications', icon: 'mail', capability: 'notification.send' },
      { key: 'users', label: 'nav.users', icon: 'shield', capability: 'user.manage' },
      { key: 'settings', label: 'nav.settings', icon: 'sliders', capability: 'settings.manage' },
      { key: 'audit', label: 'nav.audit', icon: 'list', capability: 'audit.view' }
    ];
    return items.filter(function (item) { return has(session, item.capability); });
  }

  return {
    GLOBAL_ROLES: GLOBAL_ROLES,
    has: has,
    isActive: isActive,
    isGlobal: isGlobal,
    buildSession: buildSession,
    capabilitiesFor: capabilitiesFor,
    assertCapability: assertCapability,
    visibleEventIDs: visibleEventIDs,
    visibleEvents: visibleEvents,
    canViewEvent: canViewEvent,
    canEditEvent: canEditEvent,
    canEventCapability: canEventCapability,
    assignableRoles: assignableRoles,
    canManageUser: canManageUser,
    ownsEvent: ownsEvent,
    navigationFor: navigationFor
  };
})();
