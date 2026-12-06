"""
PDF NEXUS - Live HTTP End-to-End API Integration & Privacy Isolation Test Suite
Starts a real Uvicorn FastAPI server and exercises:
health, auth, upload, per-document 256-bit token isolation (403 on unauthorized access),
empty guest listing, Mode A/B text editing, find & replace, undo/redo,
images, annotations, signatures, page operations, utilities, PDF export, and physical purge.
"""

import io
import sys
import time
import base64
import subprocess
from pathlib import Path
import requests
import pymupdf
from PIL import Image

BACKEND_DIR = Path(__file__).resolve().parent.parent
BASE_URL = "http://127.0.0.1:8011"


def create_synthetic_pdf() -> bytes:
    doc = pymupdf.open()
    p1 = doc.new_page(width=612, height=792)
    p1.insert_text((72, 100), "PDF NEXUS Test Title", fontsize=18, fontname="hebo", color=(0, 0, 0))
    p1.insert_text((72, 140), "Original sentence to edit directly.", fontsize=12, fontname="helv", color=(0, 0, 0))
    p1.insert_text((72, 180), "Sensitive token: SECRET-999", fontsize=12, fontname="cour", color=(0.8, 0, 0))
    p1.insert_text((72, 220), "ReplaceTarget word in page one.", fontsize=12, fontname="helv", color=(0, 0, 0))

    p2 = doc.new_page(width=612, height=792)
    p2.insert_text((72, 100), "Page Two Header", fontsize=16, fontname="hebo", color=(0, 0, 0))
    p2.insert_text((72, 140), "ReplaceTarget word in page two.", fontsize=12, fontname="helv", color=(0, 0, 0))

    data = doc.tobytes()
    doc.close()
    return data


def make_png_data_url() -> str:
    img = Image.new("RGBA", (80, 40), (12, 134, 235, 255))
    buf = io.BytesIO()
    img.save(buf, format="PNG")
    return "data:image/png;base64," + base64.b64encode(buf.getvalue()).decode()


def run_e2e_suite():
    proc = subprocess.Popen(
        [sys.executable, "-m", "uvicorn", "app.main:app", "--host", "127.0.0.1", "--port", "8011"],
        cwd=str(BACKEND_DIR),
        stdout=subprocess.PIPE,
        stderr=subprocess.PIPE,
    )

    try:
        for _ in range(30):
            try:
                r = requests.get(f"{BASE_URL}/api/health", timeout=1)
                if r.status_code == 200:
                    break
            except Exception:
                time.sleep(0.3)
        else:
            raise RuntimeError("Uvicorn test server failed to start in time.")

        print("[1/13] Healthcheck OK")
        r = requests.get(f"{BASE_URL}/api/health")
        assert r.status_code == 200 and r.json()["status"] == "healthy"

        print("[2/13] Invalid PDF & Path Traversal Rejection")
        bad = requests.post(
            f"{BASE_URL}/api/documents/upload",
            files={"file": ("not_a_pdf.pdf", io.BytesIO(b"plain text"), "application/pdf")},
        )
        assert bad.status_code == 400
        trav = requests.get(f"{BASE_URL}/api/pdf/utils/download/..%2F..%2Frun.py")
        assert trav.status_code in (400, 404)

        print("[3/13] Auth Registration & Login")
        email = f"qa_{int(time.time())}@pdfnexus.test"
        reg = requests.post(
            f"{BASE_URL}/api/auth/register",
            json={"email": email, "password": "Password123!", "full_name": "QA User"},
        )
        assert reg.status_code == 200 and "access_token" in reg.json()
        login = requests.post(
            f"{BASE_URL}/api/auth/login",
            json={"email": email, "password": "Password123!"},
        )
        assert login.status_code == 200 and "access_token" in login.json()

        print("[4/13] Upload PDF & Verify Per-Document Token Isolation")
        pdf_bytes = create_synthetic_pdf()
        up = requests.post(
            f"{BASE_URL}/api/documents/upload",
            files={"file": ("e2e_sample.pdf", io.BytesIO(pdf_bytes), "application/pdf")},
        )
        assert up.status_code == 200
        up_data = up.json()
        doc_id = up_data["document_id"]
        doc_token = up_data["access_token"]
        assert doc_token and len(doc_token) >= 32
        headers = {"X-Doc-Token": doc_token}

        # Guest document listing must NEVER expose uploaded documents
        guest_list = requests.get(f"{BASE_URL}/api/documents")
        assert guest_list.status_code == 200 and guest_list.json() == []

        # Unauthorized access without token or wrong token MUST return 403
        assert requests.get(f"{BASE_URL}/api/documents/{doc_id}").status_code == 403
        assert requests.get(f"{BASE_URL}/api/documents/{doc_id}/file").status_code == 403
        assert requests.get(f"{BASE_URL}/api/documents/{doc_id}", headers={"X-Doc-Token": "wrong"}).status_code == 403
        assert requests.get(f"{BASE_URL}/api/pdf/export/{doc_id}").status_code == 403

        # Authorized access succeeds
        auth_get = requests.get(f"{BASE_URL}/api/documents/{doc_id}", headers=headers)
        assert auth_get.status_code == 200
        assert len(up_data["metadata"]["pages"][0]["blocks"]) >= 4

        print("[5/13] Mode A Direct Text Edit")
        e_a = requests.post(
            f"{BASE_URL}/api/pdf/edit-text",
            headers=headers,
            json={
                "document_id": doc_id,
                "page_number": 1,
                "mode": "direct",
                "target_bbox": [72, 126, 290, 146],
                "original_text": "Original sentence to edit directly.",
                "new_text": "Direct edited sentence verified.",
                "font_family": "Helvetica",
                "font_size": 12.0,
                "font_color": "#0000FF",
                "bold": False,
                "italic": False,
                "alignment": "left",
            },
        )
        assert e_a.status_code == 200 and e_a.json()["can_undo"] is True

        print("[6/13] Mode B True Redaction & Overlay Edit")
        e_b = requests.post(
            f"{BASE_URL}/api/pdf/edit-text",
            headers=headers,
            json={
                "document_id": doc_id,
                "page_number": 1,
                "mode": "overlay",
                "target_bbox": [72, 166, 260, 186],
                "original_text": "Sensitive token: SECRET-999",
                "new_text": "Public status: VERIFIED-OK",
                "font_family": "Courier",
                "font_size": 12.0,
                "font_color": "#16a34a",
                "bold": True,
                "italic": False,
                "alignment": "left",
                "background_color": "#ffffff",
                "apply_redaction": True,
            },
        )
        assert e_b.status_code == 200 and e_b.json()["redaction_applied"] is True

        print("[7/13] Find & Replace Across Pages")
        fr = requests.post(
            f"{BASE_URL}/api/pdf/find-replace",
            headers=headers,
            json={
                "document_id": doc_id,
                "find_text": "ReplaceTarget",
                "replace_text": "UpdatedTarget",
                "mode": "overlay",
            },
        )
        assert fr.status_code == 200 and fr.json()["replacements_count"] == 2

        print("[8/13] Undo & Redo Versioning")
        undo_r = requests.post(f"{BASE_URL}/api/pdf/undo/{doc_id}", headers=headers)
        assert undo_r.status_code == 200 and undo_r.json()["can_redo"] is True
        redo_r = requests.post(f"{BASE_URL}/api/pdf/redo/{doc_id}", headers=headers)
        assert redo_r.status_code == 200

        print("[9/13] Insert Image, Annotation & Signature")
        png_url = make_png_data_url()
        img_r = requests.post(
            f"{BASE_URL}/api/pdf/images",
            headers=headers,
            json={
                "document_id": doc_id,
                "page_number": 1,
                "operation": "add",
                "position": [350, 300, 450, 360],
                "image_data_base64": png_url,
            },
        )
        assert img_r.status_code == 200 and len(img_r.json()["updated_inspection"]["pages"][0]["images"]) >= 1

        ann_r = requests.post(
            f"{BASE_URL}/api/pdf/annotations",
            headers=headers,
            json={
                "document_id": doc_id,
                "page_number": 1,
                "type": "highlight",
                "rect": [72, 90, 250, 110],
                "color": "#FFD700",
                "opacity": 0.45,
            },
        )
        assert ann_r.status_code == 200

        sig_r = requests.post(
            f"{BASE_URL}/api/pdf/signatures",
            headers=headers,
            json={
                "document_id": doc_id,
                "page_number": 1,
                "signature_data_url": png_url,
                "rect": [200, 650, 320, 700],
                "is_cryptographic": True,
            },
        )
        assert sig_r.status_code == 200

        print("[10/13] Page Operations (Rotate, Reorder)")
        rot_r = requests.post(
            f"{BASE_URL}/api/pdf/pages",
            headers=headers,
            json={"document_id": doc_id, "operation": "rotate", "page_number": 2, "rotation_angle": 90},
        )
        assert rot_r.status_code == 200 and rot_r.json()["new_rotation"] == 90

        reord_r = requests.post(
            f"{BASE_URL}/api/pdf/pages",
            headers=headers,
            json={"document_id": doc_id, "operation": "reorder", "page_number": 1, "page_order": [2, 1]},
        )
        assert reord_r.status_code == 200

        print("[11/13] PDF Utilities & Download Token Enforcement")
        for endpoint, payload in [
            ("/api/pdf/utils/compress", {"document_id": doc_id, "level": "medium"}),
            ("/api/pdf/utils/watermark", {"document_id": doc_id, "text": "DRAFT"}),
            ("/api/pdf/utils/page-numbers", {"document_id": doc_id, "position": "bottom-center"}),
            ("/api/pdf/utils/protect", {"document_id": doc_id, "password": "TestPassword!"}),
        ]:
            ur = requests.post(f"{BASE_URL}{endpoint}", headers=headers, json=payload)
            assert ur.status_code == 200 and "download_url" in ur.json()
            dl_url = ur.json()["download_url"]
            # Strip token to verify 403 protection
            dl_no_tok = requests.get(f"{BASE_URL}{dl_url.split('?')[0]}")
            assert dl_no_tok.status_code == 403
            # With token succeeds
            dl = requests.get(f"{BASE_URL}{dl_url}")
            assert dl.status_code == 200 and len(dl.content) > 100

        print("[12/13] Export Final Edited PDF & Verify Persisted Changes")
        exp = requests.get(f"{BASE_URL}/api/pdf/export/{doc_id}", headers=headers)
        assert exp.status_code == 200
        exported_doc = pymupdf.open(stream=exp.content, filetype="pdf")
        assert len(exported_doc) == 2
        assert exported_doc[0].rotation == 90
        p1_text = exported_doc[1].get_text()
        assert "Direct edited sentence verified." in p1_text
        assert "SECRET-999" not in p1_text
        assert "Public status: VERIFIED-OK" in p1_text
        assert "UpdatedTarget" in p1_text
        exported_doc.close()

        print("[13/13] Ephemeral Purge Verification")
        purge = requests.post(f"{BASE_URL}/api/documents/{doc_id}/purge?token={doc_token}")
        assert purge.status_code == 200 and purge.json()["purged"] is True
        # After purge, document must be completely gone (404)
        after_purge = requests.get(f"{BASE_URL}/api/documents/{doc_id}", headers=headers)
        assert after_purge.status_code == 404
        print("\nALL 13 END-TO-END HTTP API & PRIVACY ISOLATION TESTS PASSED!")

    finally:
        proc.terminate()
        try:
            proc.wait(timeout=5)
        except subprocess.TimeoutExpired:
            proc.kill()


if __name__ == "__main__":
    run_e2e_suite()
