import gradio as gr
import torch
from PIL import Image, ImageDraw, ImageFont, ImageOps
from transformers import AutoImageProcessor, AutoModelForObjectDetection


MODEL_ID = "TopKek/detr-resnet-50_plastic_in_river"
DEVICE = torch.device("cuda" if torch.cuda.is_available() else "cpu")

processor = AutoImageProcessor.from_pretrained(MODEL_ID)
model = AutoModelForObjectDetection.from_pretrained(MODEL_ID).to(DEVICE)
model.eval()


def detect_plastic(image: Image.Image, threshold: float):
    if image is None:
        raise gr.Error("Upload an image to run plastic detection.")

    image = ImageOps.exif_transpose(image).convert("RGB")
    inputs = processor(images=image, return_tensors="pt").to(DEVICE)
    target_sizes = torch.tensor([image.size[::-1]], device=DEVICE)

    with torch.inference_mode():
        outputs = model(**inputs)

    result = processor.post_process_object_detection(
        outputs,
        target_sizes=target_sizes,
        threshold=float(threshold),
    )[0]
    annotated = image.copy()
    draw = ImageDraw.Draw(annotated)
    font = ImageFont.load_default()
    detections = []

    for score, label_id, box in zip(
        result["scores"], result["labels"], result["boxes"]
    ):
        confidence = float(score.item())
        class_id = int(label_id.item())
        label = model.config.id2label.get(class_id, str(class_id))
        x_min, y_min, x_max, y_max = (
            round(float(value), 2) for value in box.tolist()
        )
        draw.rectangle((x_min, y_min, x_max, y_max), outline="#00e5ff", width=3)
        draw.text(
            (x_min, max(0, y_min - 14)),
            f"{label} {confidence:.0%}",
            fill="#00e5ff",
            font=font,
        )
        detections.append(
            {
                "label": label,
                "score": round(confidence, 4),
                "box": {
                    "xmin": x_min,
                    "ymin": y_min,
                    "xmax": x_max,
                    "ymax": y_max,
                },
            }
        )

    return annotated, detections


demo = gr.Interface(
    fn=detect_plastic,
    inputs=[
        gr.Image(type="pil", label="Reef or water image"),
        gr.Slider(0.0, 1.0, value=0.3, step=0.05, label="Confidence threshold"),
    ],
    outputs=[
        gr.Image(type="pil", label="Detections"),
        gr.JSON(label="Detection results"),
    ],
    title="Reefwatch Plastic Detector",
    description=(
        "Experimental river-plastic detector. Reef and underwater accuracy "
        "has not been validated."
    ),
    api_name="predict",
)

if __name__ == "__main__":
    demo.launch()
