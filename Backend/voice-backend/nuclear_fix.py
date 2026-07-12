import os
import shutil
import site
import glob

site_packages = site.getusersitepackages()
onnx_capi = os.path.join(site_packages, "onnxruntime", "capi")

print(f"Scanning for hidden NVIDIA DLLs in: {site_packages}")

# Find EVERY folder that starts with "nvidia" (catches both 'nvidia' and 'nvidia_cudnn_cu13')
nvidia_folders = [os.path.join(site_packages, d) for d in os.listdir(site_packages) if d.lower().startswith("nvidia")]

dlls_to_copy = []
for folder in nvidia_folders:
    # Grab every single .dll file hiding inside these folders
    dlls_to_copy.extend(glob.glob(os.path.join(folder, "**", "*.dll"), recursive=True))

print(f"Found {len(dlls_to_copy)} NVIDIA DLLs. Forcing them into ONNX...")

copied = 0
for dll in dlls_to_copy:
    try:
        shutil.copy(dll, onnx_capi)
        copied += 1
    except Exception:
        pass

print(f"SUCCESS: {copied} DLLs physically locked into the ONNX Engine!")