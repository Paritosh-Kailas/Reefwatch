import base64
import io
import json
from pathlib import Path

import numpy
import torch
import torch.nn.functional as functional
from PIL import Image
from torchvision import transforms
from torchvision.models import efficientnet_b0


class EndpointHandler:
    def __init__(self, path=""):
        model_path = Path(path or ".")
        with (model_path / "config.json").open(encoding="utf-8") as file:
            config = json.load(file)
        with (model_path / "idx_to_class.json").open(encoding="utf-8") as file:
            self.labels = json.load(file)

        self.temperature = float(config.get("temperature", 1.002572))
        self.device = torch.device("cuda" if torch.cuda.is_available() else "cpu")
        self.model = efficientnet_b0(weights=None, num_classes=int(config["num_classes"]))
        state = torch.load(
            model_path / "model_state_dict.pt",
            map_location="cpu",
            weights_only=True,
        )
        self.model.load_state_dict(state)
        self.model.to(self.device).eval()

        self.transform = transforms.Compose(
            [
                transforms.Resize((224, 224)),
                transforms.ToTensor(),
                transforms.Normalize(
                    mean=[0.485, 0.456, 0.406],
                    std=[0.229, 0.224, 0.225],
                ),
            ]
        )

    @staticmethod
    def _decode_image(value):
        if isinstance(value, Image.Image):
            return value.convert("RGB")
        if isinstance(value, numpy.ndarray):
            if value.dtype != numpy.uint8:
                raise ValueError("numpy image inputs must use uint8 values")
            return Image.fromarray(value).convert("RGB")
        if isinstance(value, (bytes, bytearray, memoryview)):
            return Image.open(io.BytesIO(value)).convert("RGB")
        if isinstance(value, str):
            encoded = value.partition(",")[2] if value.startswith("data:") else value
            try:
                image_bytes = base64.b64decode(encoded, validate=True)
                return Image.open(io.BytesIO(image_bytes)).convert("RGB")
            except (ValueError, OSError) as error:
                raise ValueError("inputs must be an image or base64-encoded image") from error
        raise ValueError("inputs must be an image or base64-encoded image")

    def __call__(self, data):
        if not isinstance(data, dict) or "inputs" not in data:
            raise ValueError("Request body must contain an 'inputs' image")

        image = self._decode_image(data["inputs"])
        batch = self.transform(image).unsqueeze(0).to(self.device)

        with torch.inference_mode():
            logits = self.model(batch) / self.temperature
            probabilities = functional.softmax(logits, dim=1)[0]
            scores, indices = torch.topk(probabilities, k=min(5, probabilities.numel()))

        return [
            {"label": self.labels[str(index.item())], "score": float(score.item())}
            for score, index in zip(scores, indices)
        ]
