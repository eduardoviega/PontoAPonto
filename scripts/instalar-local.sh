#!/usr/bin/env bash
# Instala o que roda NESTE computador e fica fora do git: o ambiente Python da malha 3D (.venv-3d) e o
# Hunyuan3D-2mv (código em ferramentas/Hunyuan3D-2, pesos em ferramentas/modelos). Pode rodar de novo: o que já
# existe é reaproveitado.
#
# Uso (Git Bash, na raiz do projeto):  bash scripts/instalar-local.sh
# Precisa: Python ≥ 3.11 com o uv (python -m pip install --user uv), git, placa NVIDIA com CUDA 12 (~6 GB livres).
# Download: ~2,5 GB do PyTorch + ~5 GB de pesos. Licença do Hunyuan3D: Tencent Hunyuan Community (não vale na
# União Europeia, no Reino Unido e na Coreia do Sul).
set -e
cd "$(dirname "$0")/.."
PY=.venv-3d/Scripts/python.exe
[ -x "$PY" ] || PY=.venv-3d/bin/python

echo "== 1/6 ambiente .venv-3d (Python 3.11)"
[ -d .venv-3d ] || python -m uv venv --python 3.11 .venv-3d
PY=.venv-3d/Scripts/python.exe
[ -x "$PY" ] || PY=.venv-3d/bin/python

echo "== 2/6 PyTorch com CUDA 12.4"
python -m uv pip install --python "$PY" torch torchvision --index-url https://download.pytorch.org/whl/cu124

echo "== 3/6 dependências (malha, carreiras, recorte e SAM)"
python -m uv pip install --python "$PY" diffusers transformers accelerate einops opencv-python numpy omegaconf tqdm \
  trimesh pymeshlab scikit-image pyyaml huggingface_hub potpourri3d rembg onnxruntime scipy networkx rtree
# O código do Hunyuan3D-2 quebra com transformers ≥ 4.50; estas versões funcionam juntas.
python -m uv pip install --python "$PY" "transformers==4.49.0" "diffusers==0.32.2" "huggingface-hub==0.29.3" "accelerate==1.4.0"

echo "== 4/6 código do Hunyuan3D-2"
[ -d ferramentas/Hunyuan3D-2 ] || git clone --depth 1 https://github.com/Tencent-Hunyuan/Hunyuan3D-2.git ferramentas/Hunyuan3D-2

echo "== 5/6 pesos: Hunyuan3D-2mv turbo (forma) + VAE turbo"
# Sem o Xet (o download por ele travava nesta rede); os pesos ficam no projeto, não no cache do usuário.
HF_HUB_DISABLE_XET=1 "$PY" -c "
from huggingface_hub import hf_hub_download
for repo, f in [('tencent/Hunyuan3D-2mv', 'hunyuan3d-dit-v2-mv-turbo/config.yaml'),
                ('tencent/Hunyuan3D-2mv', 'hunyuan3d-dit-v2-mv-turbo/model.fp16.safetensors'),
                ('tencent/Hunyuan3D-2', 'hunyuan3d-vae-v2-0-turbo/config.yaml'),
                ('tencent/Hunyuan3D-2', 'hunyuan3d-vae-v2-0-turbo/model.fp16.safetensors')]:
    print(hf_hub_download(repo, f, local_dir='ferramentas/modelos/' + repo))
"

echo "== 6/6 conferência"
"$PY" -c "import torch, transformers, diffusers, trimesh, potpourri3d, rembg; print('torch', torch.__version__, '| CUDA', torch.cuda.is_available(), '|', torch.cuda.get_device_name(0) if torch.cuda.is_available() else 'sem placa')"
echo "Pronto. Os modelos do recorte (isnet) e do SAM são baixados pelo rembg no primeiro uso (~/.u2net)."
