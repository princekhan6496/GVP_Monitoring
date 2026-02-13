# GVP Monitoring System - Complete Testing Guide

## Current Status
✅ **Backend API:** Fully functional and tested  
✅ **Frontend Code:** Updated with enhanced error logging  
⏳ **Integration Test:** Pending browser-based testing

---

## How to Verify Everything Works

### Step 1: Verify Backend Server is Running

```bash
# Check if server is responding
curl http://localhost:5000/api/gvp \
  -H "Authorization: Bearer test"
```

**Expected Result:** Should return JSON (maybe with error about invalid token, but that's OK - means server is running)

### Step 2: Open Officer Dashboard & Check Console

1. Open **http://localhost:3001/frontend/officer-dashboard.html** in your browser
2. Open **Developer Tools** (Press `F12`)
3. Go to **Console** tab
4. Login with: `fishanoff` / `password`
5. After login, click on a GVP row's **"View"** button
6. **Watch the console output** - you should see these messages in order:

```
[viewGVPDetails] Fetching GVP ID: ...
Auth Token: Present
[viewGVPDetails] Response status: 200, ok: true
[viewGVPDetails] Response data: { success: true, data: { id: ..., gvp_code: 'gvp1', ... } }
[viewGVPDetails] Calling showGVPDetailsModal with data
[showGVPDetailsModal] Called with GVP: { ...full GVP object... }
[showGVPDetailsModal] Latest cycle: { ...cycle object with photos... }
[showGVPDetailsModal] Modal HTML set, adding show class
[showGVPDetailsModal] Modal shown
```

### Step 3: Interpret Console Messages

| Message | Means | Action |
|---------|-------|--------|
| `[viewGVPDetails] Fetching GVP ID: ...` | Request starting | ✅ Good |
| `Auth Token: Present` | Auth token found | ✅ Good |
| `Response status: 200, ok: true` | API call successful | ✅ Good |
| `Response data: { success: true, ...` | Server returned correct format | ✅ Good |
| `Calling showGVPDetailsModal` | Preparing to show modal | ✅ Good |
| `Modal shown` | Modal added to page | ✅ Modal should appear |
| `Image load failed` | Photo file missing | ⚠️ Expected (images in temp folder don't exist) |
| `Before photo loaded` | Image file found | ✅ Image displayed |
| `After photo loaded` | Image file found | ✅ Image displayed |

### Step 4: Expected Behavior

**If Everything Works:**
- Modal should appear on screen with GVP details
- Modal shows GVP code, location, status, worker name, etc.
- Before/After photos may show "Photo not available" (because images don't exist yet)
- No JavaScript errors in console

**If Issues Appear:**

**Issue: "Failed to load GVP details (Status: 404)"**
- Means `/api/gvp/:id` endpoint returned 404
- Likely cause: Officer's ward_id doesn't match GVP's ward_id
- Check: Database - make sure officer and GVP are in same ward

**Issue: "Response status: 404, ok: false"**
- Same as above - endpoint not found

**Issue: "Invalid or expired token" or "User not found or inactive"**
- Token was rejected by server
- Try: Clear localStorage and login again (`localStorage.clear()` in console)

**Issue: "Modal element not found"**
- HTML element missing from page
- This shouldn't happen - check if file wasn't saved correctly

**Issue: Modal doesn't appear even with all logs showing success**
- CSS issue - modal exists but isn't displaying
- Check: Open browser Inspector, search for `<div id="detailsModal">`
- Check: If element has `class="modal show"` - if not, classList.add is failing

### Step 5: Test the Entire Flow

```javascript
// Paste this in browser console to test manually:

// Check token exists
console.log('Token:', localStorage.getItem('auth_token') ? 'Present' : 'Missing');

// Check user data
console.log('User:', JSON.parse(localStorage.getItem('user_data')));

// Manually test the fetch
const token = localStorage.getItem('auth_token');
const gvpId = 'b811694b-1053-4045-930f-07b1e1b670fe';

fetch(`http://localhost:5000/api/gvp/${gvpId}`, {
    headers: { 'Authorization': `Bearer ${token}` }
})
.then(r => {
    console.log('Status:', r.status, 'OK:', r.ok);
    return r.json();
})
.then(data => {
    console.log('Response:', data);
    console.log('Data keys:', Object.keys(data.data));
})
.catch(e => console.error('Error:', e));
```

---

## Root Cause Analysis

The error "Failed to load GVP details" appears because:

1. **Scenario 1 (Most Likely):** Browser cache or module cache isn't showing the updated error messages
   - **Fix:** Hard refresh: `Ctrl+Shift+R` (Windows) or `Cmd+Shift+R` (Mac)

2. **Scenario 2:** Token issue - token in localStorage is invalid or expired
   - **Fix:** Logout and login again

3. **Scenario 3:** Officer not assigned to same ward as GVP
   - **Fix:** Check database: `SELECT ward_id FROM gvp WHERE id = 'b811694b-1053-4045-930f-07b1e1b670fe';`
   - And: `SELECT ward_id FROM users WHERE username = 'fishanoff';`
   - Both should return `5`

4. **Scenario 4:** Server not handling request correctly
   - **Fix:** Check server logs for `[GVP Details]` messages
   - Server should print detailed logs when endpoint is called

---

## Updated Files

### Backend (`server.js`)
**Change:** Enhanced `/api/gvp/:id` endpoint with detailed logging (lines 360-426)
- Now logs: user info, query params, query results
- Returns error details on failure for easier debugging

### Frontend  (`officer-dashboard.html`)
**Change 1:** Enhanced `viewGVPDetails()` function (lines 1039-1072)
- Logs: fetch start, token presence, response status, response data
- Better error messages with status codes

**Change 2:** Enhanced `showGVPDetailsModal()` function (lines 1074-1161)
- Logs: modal creation, cycle data, modal display
- Added null checks and error logging
- Enhanced image tags with load event handlers

---

## Next Steps if Tests Pass

1. **Fix Image Storage Issue**
   - Images currently stored in `/uploads/temp/`
   - Should be stored in `/uploads/before/` or `/uploads/after/`
   - Requires fixing the upload endpoint that's using wrong folder

2. **Fix Database Image Paths**
   - Old records have paths like `.\uploads\temp\img-xxx.jpg`
   - Consider normalization script to fix existing records

3. **Test Image Display**
   - Once images are stored properly, test that photos display in modal

4. **Verify on Real Images**
   - Ask a worker to upload a new cleaning cycle photo
   - Verify it appears in officer dashboard

---

## Commands for Quick Debugging

```bash
# 1. Check if backend is running
curl http://localhost:5000/api/health

# 2. Check if frontend is running
curl http://localhost:3001/frontend/officer-dashboard.html

# 3. Check if database has the test GVP
mysql -u gvp_user -p gvp_monitoring -e "SELECT gvp_code, ward_id FROM gvp WHERE gvp_code = 'gvp1';"

# 4. Check if officer exists and has correct ward
mysql -u gvp_user -p gvp_monitoring -e "SELECT username, ward_id, role FROM users WHERE username = 'fishanoff';"

# 5. Check images in database (may be empty paths)
mysql -u gvp_user -p gvp_monitoring -e "SELECT file_path FROM images WHERE gvp_id = 'b811694b-1053-4045-930f-07b1e1b670fe';"
```

---

**Last Updated:** Feb 13, 2026  
**Testing Status:** Awaiting browser console verification
