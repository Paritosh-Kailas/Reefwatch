# Local CPU inference

This optional worker runs coral-bleaching classification and river-plastic object
detection on the same machine as the Reefwatch Node backend. It does not use a
Hugging Face Inference Provider or paid endpoint. It downloads model weights
from Hugging Face on first use and caches them in the normal Hugging Face cache.
The local worker processes scan images locally; the existing species classifier
continues to send images to its configured Hugging Face Space or endpoint.

## Setup on Windows

From `server/`, create a Python environment, install the CPU-only PyTorch wheel,
then install the other requirements:

```powershell
py -3 -m venv local-inference\.venv
.\local-inference\.venv\Scripts\python.exe -m pip install --upgrade pip
.\local-inference\.venv\Scripts\python.exe -m pip install torch torchvision --index-url https://download.pytorch.org/whl/cpu
.\local-inference\.venv\Scripts\python.exe -m pip install -r local-inference\requirements.txt
```

In `server/.env`, enable the worker and point it at that Python executable:

```dotenv
LOCAL_AI_ENABLED=true
LOCAL_AI_PYTHON=local-inference\.venv\Scripts\python.exe
LOCAL_AI_PLASTIC_THRESHOLD=0.3
```

Restart the backend after changing the environment. The first AI scan downloads
both model weights and loads them into memory, so it will take longer than later
scans. Inference is CPU-only and sequential; a busy or low-memory computer may
take a long time or fail to load the models. The worker reports failures instead
of saving a scan that appears to have complete results.

When `LOCAL_AI_ENABLED` is unset or not `true`, existing species scans continue
without the local analyses. The worker is started lazily when the first scan
needs it and stays loaded while the backend runs.

## Models and limits

- Coral bleaching: `NMFS-OSI/noaa-esd-coral-bleaching-vit-classifier-v1`
  (AGPL-3.0). It classifies the whole image as `CORAL` or `CORAL_BL`; it does
  not locate bleached areas within the image or detect whether an image contains
  coral. Its reported test metrics are from the model card and are not
  independently validated by Reefwatch.
- Plastic: `TopKek/detr-resnet-50_plastic_in_river`. It returns labels,
  confidence, and image-pixel bounding boxes. It was trained for river imagery;
  accuracy on reef or underwater images is unverified. Its model repository
  does not specify a license or validation metrics. Boxes describe locations
  within the photograph, not geographic map coordinates.

Map results are attached to a scan marker only when latitude and longitude are
provided. The map popup shows bleaching classification and plastic detections
separately from species predictions.

This worker runs only where the backend process runs. Enabling it in a local
`.env` does not enable inference on the deployed Render backend.
