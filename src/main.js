import OBR from "@owlbear-rodeo/sdk";

const status = document.getElementById("status");
const timer = document.getElementById("timer");
const started = Date.now();

setInterval(() => {
  timer.textContent = Math.floor((Date.now() - started) / 1000);
}, 1000);

OBR.onReady(() => {
  status.textContent = "Connected to Owlbear.";
  for (const button of document.querySelectorAll("button[data-size]")) {
    button.addEventListener("click", async () => {
      const [width, height] = button.dataset.size.split("x").map(Number);
      await OBR.action.setWidth(width);
      await OBR.action.setHeight(height);
    });
  }
});
