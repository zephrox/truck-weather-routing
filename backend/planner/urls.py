from django.urls import path

from . import views

urlpatterns = [
    path("health", views.HealthView.as_view()),
    path("places", views.PlacesView.as_view()),
    path("plans", views.PlanView.as_view()),
    path("plans/sample", views.SamplePlanView.as_view()),
    path("plans/<str:plan_id>/corridor", views.CorridorView.as_view()),
]
