import base64
import io
import json
import os
import sys
import traceback

os.environ.setdefault("HF_HUB_DISABLE_PROGRESS_BARS", "1")
os.environ.setdefault("TOKENIZERS_PARALLELISM", "false")

import torch
from PIL import Image, ImageOps
from transformers import (
    AutoImageProcessor,
    AutoModelForImageClassification,
    AutoModelForObjectDetection,
)


BLEACHING_MODEL_ID = "NMFS-OSI/noaa-esd-coral-bleaching-vit-classifier-v1"
PLASTIC_MODEL_ID = "TopKek/detr-resnet-50_plastic_in_river"


def emit(payload):
    sys.stdout.write(json.dumps(payload, separators=(",", ":")) + "\n")
    sys.stdout.flush()


def load_models():
    torch.set_num_threads(max(1, int(os.environ.get("LOCAL_AI_NUM_THREADS", "2"))))
    bleaching_processor = AutoImageProcessor.from_pretrained(BLEACHING_MODEL_ID)
    bleaching_model = AutoModelForImageClassification.from_pretrained(
        BLEACHING_MODEL_ID
    ).to("cpu")
    plastic_processor = AutoImageProcessor.from_pretrained(PLASTIC_MODEL_ID)
    plastic_model = AutoModelForObjectDetection.from_pretrained(
        PLASTIC_MODEL_ID
    ).to("cpu")
    bleaching_model.eval()
    plastic_model.eval()

    threshold = float(os.environ.get("LOCAL_AI_PLASTIC_THRESHOLD", "0.3"))
    if not 0 <= threshold <= 1:
        raise ValueError("LOCAL_AI_PLASTIC_THRESHOLD must be between 0 and 1")
    return (
        bleaching_processor,
        bleaching_model,
        plastic_processor,
        plastic_model,
        threshold,
    )


def analyze_image(image_bytes, models):
    image = Image.open(io.BytesIO(image_bytes))
    if image.width * image.height > 40_000_000:
        raise ValueError("Image exceeds the local model pixel limit")
    image = ImageOps.exif_transpose(image).convert("RGB")
    (
        bleaching_processor,
        bleaching_model,
        plastic_processor,
        plastic_model,
        threshold,
    ) = models

    with torch.inference_mode():
        bleaching_inputs = bleaching_processor(images=image, return_tensors="pt")
        bleaching_logits = bleaching_model(**bleaching_inputs).logits[0]
        bleaching_scores = torch.softmax(bleaching_logits, dim=-1)
        bleaching_class = int(torch.argmax(bleaching_scores).item())
        bleaching_labels = bleaching_model.config.id2label
        bleaching_label = bleaching_labels.get(
            bleaching_class, bleaching_labels.get(str(bleaching_class))
        )

        plastic_inputs = plastic_processor(images=image, return_tensors="pt")
        plastic_outputs = plastic_model(**plastic_inputs)
        target_sizes = torch.tensor([[image.height, image.width]])
        plastic_result = plastic_processor.post_process_object_detection(
            plastic_outputs,
            target_sizes=target_sizes,
            threshold=threshold,
        )[0]

    plastic_detections = []
    for score, label_id, box in zip(
        plastic_result["scores"],
        plastic_result["labels"],
        plastic_result["boxes"],
    ):
        class_id = int(label_id.item())
        labels = plastic_model.config.id2label
        label = labels.get(class_id, labels.get(str(class_id), str(class_id)))
        if label == "NOT_PLASTIC_WASTE":
            continue

        x_min, y_min, x_max, y_max = (
            round(float(value), 2) for value in box.tolist()
        )
        plastic_detections.append(
            {
                "label": label,
                "confidence": round(float(score.item()), 4),
                "boundingBox": {
                    "xMin": x_min,
                    "yMin": y_min,
                    "xMax": x_max,
                    "yMax": y_max,
                },
            }
        )

    plastic_detections.sort(key=lambda item: item["confidence"], reverse=True)
    return {
        "coralBleaching": {
            "label": bleaching_label,
            "confidence": round(float(bleaching_scores[bleaching_class].item()), 4),
            "modelUsed": BLEACHING_MODEL_ID,
        },
        "plastic": {
            "modelUsed": PLASTIC_MODEL_ID,
            "detections": plastic_detections[:20],
        },
    }


def main():
    try:
        models = load_models()
    except Exception:
        traceback.print_exc(file=sys.stderr)
        emit({"type": "startup_error"})
        return 1

    emit({"type": "ready"})
    for line in sys.stdin:
        request = None
        try:
            request = json.loads(line)
            image_bytes = base64.b64decode(request["imageBase64"], validate=True)
            result = analyze_image(image_bytes, models)
            emit({"id": request["id"], "ok": True, "result": result})
        except Exception:
            traceback.print_exc(file=sys.stderr)
            request_id = request.get("id") if isinstance(request, dict) else None
            emit({"id": request_id, "ok": False})

    return 0


if __name__ == "__main__":
    raise SystemExit(main())
