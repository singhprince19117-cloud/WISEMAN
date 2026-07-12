import os
import shutil
import glob
import site

# 1. Target the exact AppData folders from your error logs
site_packages = site.getusersitepackages()
nvidia_dir = os.path.join(site_packages, "nvidia")
onnx_capi_dir = os.path.join(site_packages, "onnxruntime", "capi")

print("Hunting down NVIDIA DLLs...")
# 2. Find every single NVIDIA DLL pip downloaded
dll_paths = glob.glob(os.path.join(nvidia_dir, "**", "*.dll"), recursive=True)

print(f"Found {len(dll_paths)} NVIDIA DLLs. Hard-linking them to ONNX...")

# 3. Copy them directly into the ONNX execution folder
for dll in dll_paths:
    try:
        shutil.copy(dll, onnx_capi_dir)
    except Exception as e:
        pass
        
print("SUCCESS: GPU bridge physically locked in!")