/**
 * ResourceService.gs — event materials on Google Drive.
 *
 * Visibility model
 *  PUBLIC      the file is explicitly published: a link-sharing viewer grant is
 *              created on Drive because the whole point is anonymous access.
 *  REGISTERED  the file stays private; the app streams it to a participant who
 *              proves ownership of a confirmed registration token.
 *  ADMIN       the file stays private; only authenticated staff can fetch it.
 *
 * HTML uploads are never rendered inside the portal. They are offered as a
 * download with an explicit warning, which keeps uploaded markup out of the
 * privileged origin.
 */

var RESOURCE_IMAGE_TYPES = ['image/jpeg', 'image/png', 'image/webp'];

function driveFolder_() {
  var folderId = getDriveFolderId_() ||
    extractDriveFolderId_(String(getSetting_('DriveFolderId', '') || ''));
  if (!folderId) {
    throw new AppError_(
      'No Drive folder is configured yet. Open Settings → General → “Drive folder for materials”, paste the folder link and save, then try again.',
      'CONFIG_MISSING'
    );
  }
  try {
    return DriveApp.getFolderById(folderId);
  } catch (err) {
    throw new AppError_('The configured Drive folder is not accessible to this deployment.', 'CONFIG_MISSING');
  }
}

function eventFolder_(event) {
  var root = driveFolder_();
  var name = (event.Slug || event.EventID) + ' — ' + (String(event.StartDate || '').slice(0, 4) || 'event');
  var existing = root.getFoldersByName(name);
  if (existing.hasNext()) return existing.next();
  return root.createFolder(name);
}

function uploadResource_(session, payload, blob) {
  var input = payload || {};
  var eventID = String(input.eventID || '');
  var context = loadEventContext_();
  if (!Perm.canEventCapability(session, context, eventID, 'resource.manage')) {
    throw new AppError_('Your role cannot manage materials for this event.', 'FORBIDDEN');
  }
  var event = mapById_(context.events, 'EventID')[eventID];
  if (!event) throw new AppError_('Event not found.', 'NOT_FOUND');

  var type = assertEnum_(input.type || 'DOCUMENT', CONFIG.RESOURCE_TYPES, 'Material type');
  var visibility = assertEnum_(input.visibility || 'ADMIN', CONFIG.RESOURCE_VISIBILITIES, 'Visibility');
  var title = assertText_(input.title, 'Material title', 200, true);
  var titleMY = assertText_(input.titleMY, 'Material title (Bahasa Melayu)', 200, false);
  var externalUrl = '';

  if (type === 'LINK') {
    externalUrl = assertUrl_(input.externalUrl, 'External link', true);
    if (!blob) {
      var linkRecord = {
        ResourceID: newId_('RES'),
        EventID: eventID,
        Title: title,
        TitleMY: titleMY,
        ResourceType: 'LINK',
        DriveFileID: '',
        ExternalUrl: externalUrl,
        MimeType: 'text/uri-list',
        FileSize: 0,
        Visibility: visibility,
        DisplayOrder: assertInteger_(input.displayOrder, 'Display order', { min: 0, max: 999, fallback: 99 }),
        UploadedBy: session.userID,
        UploadedAt: nowIso_(),
        Status: 'ACTIVE'
      };
      insertRecord_('eventResources', linkRecord);
      audit_(session, 'RESOURCE_LINK_ADD', 'EVENT', eventID, null, { title: title, visibility: visibility });
      return serialiseResource_(linkRecord);
    }
  }

  if (!blob) throw new AppError_('Choose a file to upload, or add an external link.', 'VALIDATION', { field: 'file' });
  var mimeType = String((blob.getContentType && blob.getContentType()) || input.mimeType || '').toLowerCase();
  var bytes = blob.getBytes();
  if (!CONFIG.ALLOWED_RESOURCE_MIME[mimeType]) {
    throw new AppError_(
      'That file type is not allowed. Supported: JPG, PNG, WebP, PDF, PPT, PPTX, DOCX, XLSX and HTML.',
      'VALIDATION',
      { field: 'file' }
    );
  }
  if (bytes.length > CONFIG.MAX_RESOURCE_BYTES) {
    throw new AppError_('Files must be 25 MB or smaller.', 'VALIDATION', { field: 'file' });
  }

  var fileName = assertText_(input.fileName || blob.getName() || 'material', 'File name', 180, true);
  var safeName = fileName.replace(/[\\/:*?"<>|]/g, '-');
  var upload = blob.setName(safeName);

  var permissions = [];
  var folder = eventFolder_(event);
  var file = folder.createFile(upload);
  var fileID = file.getId();

  if (visibility === 'PUBLIC') {
    try {
      file.setSharing(DriveApp.Access.ANYONE_WITH_LINK, DriveApp.Permission.VIEW);
      permissions.push('ANYONE_WITH_LINK/VIEW');
    } catch (err) {
      // A Workspace policy may forbid link sharing. Keep the file private and
      // tell the administrator rather than pretending it is public.
      permissions.push('LINK_SHARING_BLOCKED');
    }
  } else {
    try {
      file.setSharing(DriveApp.Access.PRIVATE, DriveApp.Permission.NONE);
    } catch (ignore) {}
  }

  var record = {
    ResourceID: newId_('RES'),
    EventID: eventID,
    Title: title,
    TitleMY: titleMY,
    ResourceType: type,
    DriveFileID: fileID,
    ExternalUrl: '',
    MimeType: mimeType,
    FileSize: bytes.length,
    Visibility: visibility,
    DisplayOrder: assertInteger_(input.displayOrder, 'Display order', { min: 0, max: 999, fallback: 99 }),
    UploadedBy: session.userID,
    UploadedAt: nowIso_(),
    Status: 'ACTIVE'
  };
  insertRecord_('eventResources', record);
  audit_(session, 'RESOURCE_UPLOAD', 'EVENT', eventID, null, {
    title: title,
    type: type,
    visibility: visibility,
    size: bytes.length,
    sharing: permissions.join(',')
  });

  var saved = serialiseResource_(record);
  saved.linkSharingBlocked = permissions.indexOf('LINK_SHARING_BLOCKED') !== -1;
  return saved;
}

function updateResource_(session, payload) {
  var input = payload || {};
  var resourceID = String(input.resourceID || '');
  var context = loadEventContext_();
  var resource = mapById_(context.resources, 'ResourceID')[resourceID];
  if (!resource) throw new AppError_('Material not found.', 'NOT_FOUND');
  if (!Perm.canEventCapability(session, context, resource.EventID, 'resource.manage')) {
    throw new AppError_('Your role cannot manage this material.', 'FORBIDDEN');
  }

  var patch = {
    Title: assertText_(input.title !== undefined ? input.title : resource.Title, 'Material title', 200, true),
    TitleMY: assertText_(input.titleMY !== undefined ? input.titleMY : resource.TitleMY, 'Material title (Bahasa Melayu)', 200, false),
    Visibility: assertEnum_(input.visibility || resource.Visibility, CONFIG.RESOURCE_VISIBILITIES, 'Visibility'),
    DisplayOrder: assertInteger_(input.displayOrder !== undefined ? input.displayOrder : resource.DisplayOrder, 'Display order', { min: 0, max: 999, fallback: 99 })
  };
  if (resource.ResourceType === 'LINK' && input.externalUrl) {
    patch.ExternalUrl = assertUrl_(input.externalUrl, 'External link', true);
  }
  updateRecord_('eventResources', resourceID, patch);

  if (resource.DriveFileID) {
    try {
      var file = DriveApp.getFileById(resource.DriveFileID);
      if (patch.Visibility === 'PUBLIC') {
        file.setSharing(DriveApp.Access.ANYONE_WITH_LINK, DriveApp.Permission.VIEW);
      } else {
        file.setSharing(DriveApp.Access.PRIVATE, DriveApp.Permission.NONE);
      }
    } catch (err) {
      console.warn('Drive sharing update failed: ' + err.message);
    }
  }

  audit_(session, 'RESOURCE_UPDATE', 'EVENT', resource.EventID, null, { title: patch.Title, visibility: patch.Visibility });
  return serialiseResource_(getRecord_('eventResources', resourceID));
}

function deleteResource_(session, input) {
  var resourceID = String((input && input.resourceID) || '');
  var context = loadEventContext_();
  var resource = mapById_(context.resources, 'ResourceID')[resourceID];
  if (!resource) throw new AppError_('Material not found.', 'NOT_FOUND');
  if (!Perm.canEventCapability(session, context, resource.EventID, 'resource.manage')) {
    throw new AppError_('Your role cannot manage this material.', 'FORBIDDEN');
  }
  if (resource.DriveFileID) {
    try {
      DriveApp.getFileById(resource.DriveFileID).setTrashed(true);
    } catch (err) {
      console.warn('Drive trash failed: ' + err.message);
    }
  }
  deleteRecord_('eventResources', resourceID);
  audit_(session, 'RESOURCE_DELETE', 'EVENT', resource.EventID, null, { title: resource.Title });
  return { deleted: true };
}

function listResources_(session, eventID) {
  var context = loadEventContext_();
  if (!Perm.canEventCapability(session, context, eventID, 'resource.view')) {
    throw new AppError_('Your role cannot view materials for this event.', 'FORBIDDEN');
  }
  var resources = (context.resources || []).filter(function (resource) {
    return String(resource.EventID) === String(eventID);
  }).sort(function (a, b) { return Number(a.DisplayOrder) - Number(b.DisplayOrder); });

  return resources.map(function (resource) {
    var item = serialiseResource_(resource);
    // Only link-shared files can be rendered as an <img>; private files are
    // delivered through apiResourcePayload instead.
    item.previewUrl = (resource.DriveFileID &&
      String(resource.Visibility).toUpperCase() === 'PUBLIC' &&
      RESOURCE_IMAGE_TYPES.indexOf(String(resource.MimeType)) !== -1)
      ? driveViewUrl_(resource.DriveFileID)
      : '';
    item.isHtml = String(resource.MimeType).toLowerCase() === 'text/html';
    item.isPdf = String(resource.MimeType).toLowerCase() === 'application/pdf';
    item.isSlides = /presentationml|powerpoint/.test(String(resource.MimeType).toLowerCase());
    return item;
  });
}

/**
 * Streams a private file to an authorised caller.
 *  - staff with resource.view (any visibility),
 *  - a participant holding a valid confirmation token for a CONFIRMED
 *    registration (REGISTERED or PUBLIC visibility only).
 */
function resourcePayload_(input) {
  var resourceID = String((input && input.resourceID) || '');
  var token = String((input && input.token) || '');
  var resource = getRecord_('eventResources', resourceID);
  if (!resource || String(resource.Status || 'ACTIVE').toUpperCase() === 'DELETED') {
    throw new AppError_('Material not found.', 'NOT_FOUND');
  }
  var visibility = String(resource.Visibility || 'ADMIN').toUpperCase();

  var authorised = false;
  var participant = null;
  if (visibility === 'REGISTERED') {
    participant = registrationByToken_(token);
    if (String(participant.EventID) !== String(resource.EventID)) {
      throw new AppError_('This material belongs to a different event.', 'FORBIDDEN');
    }
    if (String(participant.Status).toUpperCase() !== 'CONFIRMED') {
      throw new AppError_('Materials are available to confirmed participants only.', 'FORBIDDEN');
    }
    authorised = true;
  } else if (visibility === 'PUBLIC') {
    authorised = true;
  }

  if (!authorised) {
    var context = loadEventContext_();
    if (!Perm.canEventCapability(getSession_(), context, resource.EventID, 'resource.view')) {
      throw new AppError_('You are not authorised to open this material.', 'FORBIDDEN');
    }
  }

  if (!resource.DriveFileID) {
    return { externalUrl: resource.ExternalUrl, mimeType: resource.MimeType, title: resource.Title };
  }
  var file = DriveApp.getFileById(resource.DriveFileID);
  if (numberOfBytes_(file) > 10 * 1024 * 1024) {
    throw new AppError_('This file is too large to preview here. Ask the organiser for a copy.', 'TOO_LARGE');
  }
  return {
    title: resource.Title,
    mimeType: resource.MimeType,
    base64: Utilities.base64Encode(file.getBlob().getBytes()),
    fileName: file.getName()
  };
}

function numberOfBytes_(file) {
  try { return file.getSize(); } catch (err) { return 0; }
}

/** Operator helper: creates the upload folder when none is configured. */
function setupResourceFolder() {
  var existing = getDriveFolderId_();
  if (existing) {
    try {
      return { ok: true, alreadyConfigured: true, folderId: existing, name: DriveApp.getFolderById(existing).getName() };
    } catch (err) {
      throw new Error('DRIVE_FOLDER_ID is set but not accessible: ' + err.message);
    }
  }
  var folder = DriveApp.createFolder('GGN Event Materials');
  setProp_('DRIVE_FOLDER_ID', folder.getId());
  return {
    ok: true,
    created: true,
    folderId: folder.getId(),
    name: folder.getName(),
    note: 'DRIVE_FOLDER_ID has been written to Script Properties.'
  };
}
